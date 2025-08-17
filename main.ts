import * as Automerge from "@automerge/automerge";
import { DocHandle, AutomergeUrl, isValidAutomergeUrl, Repo } from "@automerge/automerge-repo";
import { WebSocketClientAdapter } from "@automerge/automerge-repo-network-websocket"
import { IndexedDBStorageAdapter } from "@automerge/automerge-repo-storage-indexeddb"

import Sortable from 'sortablejs';

interface ExerciseSet {
    loggedAt: string;
    loggedBy: string;
    performedBy: string;
    weight_kg?: number;
    reps?: number;
    duration_seconds?: number;
    notes?: string;
}

interface Exercise {
    sets: ExerciseSet[];
}

interface ParticipantInfo {
    displayName: string;
    joinedAt: string;
    leftAt: string | null;  // null = still active
}

interface Session {
    participants: Record<string, ParticipantInfo>; // userId -> info
    exercises: Record<string, Exercise>; // name -> Exercise
    startedAt: string;
    completedAt?: string;
    template: AutomergeUrl | null;
}

// Templates for workout plans
interface SessionTemplate {
    name: string;
    createdBy: string;
    createdAt: string;
    exercises: ExerciseTemplate[];
}

interface ExerciseTemplate {
    name: string;
    sets: SetTemplate[];
    notes?: string;
}

interface SetTemplate {
    weight?: number;
    reps?: number;
    duration_seconds?: number;
    notes?: string;
}

interface GymLog {
    userId: string;
    displayName: string;
    currentSessionUrl: AutomergeUrl | null;
    completedSessions: AutomergeUrl[];
    createdAt: string;
    sessionTemplates: AutomergeUrl[];
}

// Extend Window interface for global variables
declare global {
    interface Window {
        Automerge: typeof Automerge;
        repo: Repo;
        loadExistingDocument: () => Promise<void>;
        createNewDocument: () => Promise<void>;
        startNewSession: () => void;
        joinSessionFromUrlPrompt: () => void;
        clearData: () => void;
        completeSession: () => void;
        copySessionUrl: () => void;
        copyMainDocumentUrl: () => void;
        createTemplate: () => void;
        removeSessionTemplate: (url: AutomergeUrl) => void;
        editSessionTemplate(url: AutomergeUrl): Promise<void>;
        stopEditingTemplate: () => void;
        addExerciseToTemplate: () => void;
        saveTemplate: () => void;
        loadTemplateFromUrlPrompt: () => void;
        startSessionFromTemplate: (templateUrl: AutomergeUrl) => void;
        addSetToExerciseTemplate: (exerciseIndex: number, set?: SetTemplate) => void;
        copyTemplateUrl: (templateUrl: string) => void;
    }
}

const repo = new Repo({
    network: [new WebSocketClientAdapter("wss://sync.automerge.org")],
    storage: new IndexedDBStorageAdapter(),
});

let mainDocHandle: DocHandle<GymLog> | null = null;
let sessionHandle: DocHandle<Session> | null = null;
let editingTemplateHandle: DocHandle<SessionTemplate> | null = null;
let knownExerciseNames: string[];

const MAIN_DOC_URL_KEY = 'gymtracker-main-doc-url';
let maybeExistingMainDocUrl = localStorage.getItem(MAIN_DOC_URL_KEY);
if (maybeExistingMainDocUrl && isValidAutomergeUrl(maybeExistingMainDocUrl)) {
    loadMainDocument(maybeExistingMainDocUrl)
} else {
    render();
}

async function loadMainDocument(docId: AutomergeUrl): Promise<void> {
    console.log('Attempting to load main document with ID:', docId);
    mainDocHandle = await repo.find<GymLog>(docId);
    registerMainDocument(mainDocHandle)
    mainDocHandle.whenReady().then(
        async () => {
            console.log('Successfully loaded existing main document:', docId);
            const doc = await mainDocHandle?.doc()
            if (doc?.currentSessionUrl) {
                joinSession(doc.currentSessionUrl);
            }
            render();
        },
    );
    // Renders loading state
    render();
}

async function createMainDocument(username: string): Promise<void> {
    mainDocHandle = repo.create<GymLog>({
        completedSessions: [],
        sessionTemplates: [],
        userId: crypto.randomUUID(),
        displayName: username,
        createdAt: new Date().toISOString(),
        currentSessionUrl: null
    });
    console.log('Created new main document:', mainDocHandle.url);
    registerMainDocument(mainDocHandle)
    render();
}

function registerMainDocument(docHandle: DocHandle<GymLog>): void {
    docHandle.on('change', (_change: { doc: GymLog }) => {
        console.log('Main document changed, re-rendering');
        render();
    });
    localStorage.setItem(MAIN_DOC_URL_KEY, docHandle.url);
}

async function loadExistingDocument(): Promise<void> {
    const mainDocUrlInputElement = document.getElementById('existing-automerge-url-input') as HTMLInputElement;
    const mainDocUrlInput = mainDocUrlInputElement.value.trim();
    if (!isValidAutomergeUrl(mainDocUrlInput)) {
        alert('Please enter your main document Id with shape: `automerge:<uuid>)');
        return;
    }

    loadMainDocument(mainDocUrlInput);
}

async function createNewDocument(): Promise<void> {
    const usernameInput = document.getElementById('new-username-input') as HTMLInputElement;

    if (!usernameInput || usernameInput.value.trim().length === 0) {
        alert('Please enter both username and passphrase');
        return;
    }
    createMainDocument(usernameInput.value.trim());
}

function copySessionUrl(): void {
    if (sessionHandle) {
        const url = sessionHandle.url;
        navigator.clipboard.writeText(url).then(() => {
            alert('Session URL copied to clipboard! Share this with your gym buddy.');
        }).catch((_err: unknown) => {
            prompt('Copy this URL to share the session:', url);
        });
    }
}

async function startNewSession(): Promise<void> {
    const doc: GymLog = await mainDocHandle!.doc();
    const now = new Date().toISOString();
    sessionHandle = repo.create<Session>({
        participants: {
            [doc.userId]: {
                displayName: doc.displayName,
                joinedAt: now,
                leftAt: null
            }
        },
        exercises: {},
        startedAt: now,
        template: null,
    });
    registerSession(sessionHandle);
}

async function joinSessionFromUrlPrompt() {
    const url = prompt(
        'Enter session URL to join:',
        'automerge:...'
    );

    if (!url) {
        return;
    }
    const trimmed = url.trim();

    if (!isValidAutomergeUrl(trimmed)) {
        alert('Please enter a session URL with shape: `automerge:<uuid>)');
        return;
    }
    joinSession(trimmed);
}

async function joinSession(sessionUrl: AutomergeUrl): Promise<void> {
    const doc: GymLog = await mainDocHandle!.doc();

    sessionHandle = await repo.find<Session>(sessionUrl);
    sessionHandle.change((d: Session) => {
        d.participants[doc.userId] = {
            displayName: doc.displayName,
            joinedAt: new Date().toISOString(),
            leftAt: null
        };
    })
    registerSession(sessionHandle)
}

function registerSession(sessionHandle: DocHandle<Session>): void {
    sessionHandle.on('change', (_change: { doc: Session }) => {
        console.log('Session document changed, re-rendering');
        render();
    });

    mainDocHandle!.change((d: GymLog) => {
        d.currentSessionUrl = sessionHandle.url
    });

    console.log('Set up session:', sessionHandle.url);
}

function isActive(participant: ParticipantInfo): boolean {
    return participant.leftAt === null;
}

async function completeSession(): Promise<void> {
    if (!sessionHandle || !mainDocHandle) return;

    // Store in variable, because null check expires during await
    const sessionUrl: AutomergeUrl = sessionHandle.url;
    const mainDoc: GymLog = await mainDocHandle.doc();
    const now: string = new Date().toISOString();

    sessionHandle.change((d: Session) => {
        d.participants[mainDoc.userId].leftAt = now;
    })

    mainDocHandle.change((d: GymLog) => {
        d.completedSessions.push(sessionUrl)
        d.currentSessionUrl = null
    });

    sessionHandle = null;
    console.log('Session completed and archived');
}

async function getKnownExercises(mainDoc: GymLog, sessionDoc: Session | null): Promise<string[]> {
    const exerciseNames = new Set<string>();

    // Extract from completed sessions
    if (mainDoc.completedSessions) {
        const sessionPromises = Object.values(mainDoc.completedSessions).map(async (sessionUrl) => {
            try {
                const sessionHandle = await repo.find<Session>(sessionUrl);
                const session = await sessionHandle.doc();
                return Object.keys(session.exercises);
            } catch (error) {
                console.warn('Failed to load session:', sessionUrl, error);
                return [];
            }
        });

        const allExerciseArrays = await Promise.all(sessionPromises);
        allExerciseArrays.flat().forEach(name => {
            exerciseNames.add(name);
        });
    }

    // Also include exercises from current session if available
    if (sessionDoc) {
        Object.keys(sessionDoc.exercises).forEach(name => {
            exerciseNames.add(name);
        });
    }

    return Array.from(exerciseNames).sort();
}

function convertWeightToKg(value: number, unit: string): number {
    switch (unit) {
        case 'lb':
            return value / 2.20462;
        case 'kg':
        default:
            return value;
    }
}

function convertDurationToSeconds(value: number, unit: string): number {
    switch (unit) {
        case 'h':
            return value * 3600;
        case 'm':
            return value * 60;
        case 's':
        default:
            return value;
    }
}




async function render(): Promise<void> {
    console.log("Rendering")
    document.getElementById('user-setup')!.style.display = 'none';
    document.getElementById('main-menu-div')!.style.display = 'none';
    document.getElementById('active-session-div')!.style.display = 'none';
    document.getElementById('template-editor')!.style.display = 'none';
    document.getElementById('loading-screen')!.style.display = 'none';
    document.getElementById('app-content')!.style.display = 'none';

    if (!mainDocHandle) {
        document.getElementById('user-setup')!.style.display = 'block';
        return;
    }

    if (!mainDocHandle.isReady()) {
        renderLoadingScreen();
        return;
    }

    document.getElementById('app-content')!.style.display = 'block';

    const gymLog: GymLog = await mainDocHandle.doc();
    const sessionDoc: Session | null = sessionHandle?.isReady() ? await sessionHandle.doc() : null;

    // Update derived state
    knownExerciseNames = await getKnownExercises(gymLog, sessionDoc);

    document.getElementById('current-user')!.textContent = gymLog.displayName;

    if (editingTemplateHandle) {
        const editingTemplate = editingTemplateHandle.doc();
        renderTemplateEditor(editingTemplate);
        return;
    }

    if (sessionDoc) {
        await renderActiveSession(gymLog, sessionDoc);
        return;
    }

    const mainMenuDiv = document.getElementById('main-menu-div')!;
    mainMenuDiv.style.display = 'block';
    mainMenuDiv.innerHTML = "";
    mainMenuDiv.append(
        renderSessionSetup(gymLog),
        renderTemplateContainer(gymLog)
    )

    showDebugInfo()
}

function renderSessionSetup(gymLog: GymLog): HTMLDivElement {
    // Create main container
    const container = document.createElement('div');
    container.className = 'container';
    container.id = 'session-setup-div';

    // Create header
    const header = document.createElement('h3');
    header.className = 'container-header';
    header.textContent = 'Start Session';

    // Create New button
    const newButton = document.createElement('button');
    newButton.textContent = 'New';
    newButton.onclick = () => startNewSession();

    // Create Join button
    const joinButton = document.createElement('button');
    joinButton.textContent = 'Join...';
    joinButton.onclick = () => joinSessionFromUrlPrompt();

    container.append(header, newButton, joinButton)

    // Create details element for completed sessions
    if (gymLog.completedSessions.length > 1) {
        const details = document.createElement('details');
        details.ontoggle = async () => {
            // Protect against multiple append
            if (!details.open || details.querySelector('#completed-session-list')) {
                return;
            }
            const completedSessionList = await renderCompletedSessionList(gymLog);
            details.appendChild(completedSessionList);
        }

        const summary = document.createElement('summary');
        summary.textContent = `${gymLog.completedSessions.length} completed sessions`;

        details.append(summary);
        container.append(details);
    }

    return container;
}

function renderTemplateContainer(gymLog: GymLog): HTMLDivElement {
    // Create main container
    const container = document.createElement('div');
    container.className = 'container';
    container.id = 'template-container';

    // Create header
    const header = document.createElement('h3');
    header.className = 'container-header';
    header.textContent = 'Session Plans';

    // Create New Plan button
    const createButton = document.createElement('button');
    createButton.textContent = 'Create New Plan';
    createButton.onclick = () => {
        createTemplate();
        addExerciseToTemplate(); // Add one default exercise
    }

    // Create Load button
    const loadButton = document.createElement('button');
    loadButton.textContent = 'Load...';
    loadButton.onclick = () => loadTemplateFromUrlPrompt();

    container.append(header, createButton, loadButton);

    // Create details element for existing templates
    if (gymLog.sessionTemplates.length > 0) {
        const details = document.createElement('details');
        details.ontoggle = async () => {
            const templateList = await renderTemplateList(gymLog);
            details.appendChild(templateList)
        }

        // Create summary
        const summary = document.createElement('summary');
        summary.textContent = `${gymLog.sessionTemplates.length} session plans`;
        details.append(summary);
        container.append(details);
    }
    return container;
}

// Helper function to create form rows
function createFormRow(): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'form-row';
    return row;
}

function renderTemplateEditor(template: SessionTemplate) {
    let templateEditor = document.getElementById('template-editor') as HTMLDivElement;
    templateEditor.style.display = 'block';

    templateEditor.innerHTML = ""

    // Create header
    const headerRow = createFormRow();
    const header = document.createElement('label');
    header.className = 'container-header';
    header.textContent = 'Edit Plan';

    const nameInput = document.createElement('input') as HTMLInputElement;
    nameInput.type = 'text';
    nameInput.id = 'template-name-input';
    nameInput.value = template.name;
    nameInput.placeholder = 'Push Day';
    nameInput.addEventListener('blur', () => {
        editingTemplateHandle?.change((d: SessionTemplate) => {
            d.name = nameInput.value;
        });
    });

    headerRow.append(header, nameInput);

    // Create exercises container
    const exercisesBuilder = document.createElement('div');
    exercisesBuilder.id = 'template-exercises-builder';

    template.exercises.forEach((exerciseTemplate, index) => {
        exercisesBuilder.appendChild(renderEditableExerciseTemplate(exerciseTemplate, index));
    });

    // Initialize sortable for exercises
    Sortable.create(exercisesBuilder, {
        animation: 150,
        onEnd: (evt) => {
            const oldIndex = evt.oldIndex!;
            const newIndex = evt.newIndex!;

            if (oldIndex == newIndex) {
                return;
            }

            editingTemplateHandle?.change((d: SessionTemplate) => {
                // Deep copy the exercise
                const exerciseToMove = JSON.parse(JSON.stringify(d.exercises[oldIndex]))
                // Remove and insert
                d.exercises.splice(oldIndex, 1);
                d.exercises.splice(newIndex, 0, exerciseToMove);
            });

        }
    });

    const actionsRow = createFormRow();

    const addExerciseBtn = document.createElement('button');
    addExerciseBtn.textContent = 'Add Exercise';
    addExerciseBtn.onclick = () => addExerciseToTemplate();

    const saveBtn = document.createElement('button');
    saveBtn.textContent = 'Done';
    saveBtn.className = "ok-btn";
    saveBtn.onclick = () => stopEditingTemplate();

    actionsRow.append(addExerciseBtn, saveBtn);

    // Assemble the editor
    templateEditor.append(headerRow, exercisesBuilder, actionsRow);
}

function renderEditableExerciseTemplate(exercise: ExerciseTemplate, exerciseIndex: number): HTMLDivElement {

    const exerciseId = `template-exercise-${exerciseIndex}`;
    const exerciseDiv = document.createElement('div');
    exerciseDiv.className = 'template-exercise';

    const exerciseHeader = createFormRow()


    const nameLabel = document.createElement('label');
    nameLabel.textContent = 'Exercise Name:';

    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'template-exercise-name';
    nameInput.placeholder = 'Start typing exercise name...';
    nameInput.value = exercise.name;
    nameInput.setAttribute('list', 'exercise-suggestions');
    nameInput.addEventListener('blur', () => {
        editingTemplateHandle?.change((d: SessionTemplate) => {
            d.exercises[exerciseIndex].name = nameInput.value;
        });
    });

    const exerciseDatalist = document.createElement('datalist');
    exerciseDatalist.id = 'exercise-suggestions';
    knownExerciseNames.forEach(exerciseName => {
        const option = document.createElement('option');
        option.value = exerciseName;
        exerciseDatalist.appendChild(option);
    });

    // Add close button in top right corner
    const removeButton = document.createElement('button');
    removeButton.className = 'close-btn';
    removeButton.textContent = '×';
    removeButton.title = 'Remove exercise';
    removeButton.onclick = () => exerciseDiv.remove();

    exerciseHeader.append(nameLabel, nameInput);

    // Create the sets container section
    const setsContainerDiv = document.createElement('div');
    setsContainerDiv.className = 'template-sets-container';

    const setsLabel = document.createElement('strong');
    setsLabel.textContent = 'Sets:';

    const setsListDiv = document.createElement('div');
    setsListDiv.className = 'template-sets-list';
    setsListDiv.id = `${exerciseId}-sets`;

    exercise.sets.forEach((setTemplate, setIndex) => {
        setsListDiv.appendChild(renderEditableSetTemplate(setTemplate, exerciseIndex, setIndex));
    });

    // Initialize sortable for sets within this exercise
    Sortable.create(setsListDiv, {
        animation: 150,
        onEnd: (evt) => {
            const oldIndex = evt.oldIndex!;
            const newIndex = evt.newIndex!;

            if (oldIndex == newIndex) {
                return;
            }

            editingTemplateHandle?.change((d: SessionTemplate) => {
                const exercise = d.exercises[exerciseIndex];
                // Create a shallow copy using spread
                const setToMove = JSON.parse(JSON.stringify(exercise.sets[oldIndex]));
                // Remove and insert
                exercise.sets.splice(oldIndex, 1);
                exercise.sets.splice(newIndex, 0, setToMove);
            });
        }
    });

    const addSetButton = document.createElement('button');
    addSetButton.textContent = 'Add Set';
    addSetButton.style.marginTop = '5px';
    addSetButton.onclick = () => addSetToExerciseTemplate(exerciseIndex);

    setsContainerDiv.append(setsLabel, setsListDiv, addSetButton);

    exerciseDiv.append(exerciseHeader, setsContainerDiv, removeButton);
    return exerciseDiv
}

function renderEditableSetTemplate(setTemplate: SetTemplate, exerciseIndex: number, setIndex: number): HTMLDivElement {
    const setDiv = document.createElement('div') as HTMLDivElement;
    setDiv.className = 'template-set';
    // Create main input row
    const mainRow = document.createElement('div');
    mainRow.className = 'set-input-row';


    // Weight input section
    const weightGroup = document.createElement('div');
    weightGroup.className = 'set-input-group';

    const weightLabel = document.createElement('label');
    weightLabel.className = 'set-input-label';
    weightLabel.textContent = 'Weight:';

    const weightInput = document.createElement('input') as HTMLInputElement;
    weightInput.type = 'number';
    weightInput.className = 'set-input-field set-input-field--weight';
    weightInput.step = '0.5';
    weightInput.value = setTemplate.weight?.toString() || '';
    weightInput.placeholder = '80';

    // Update weight on blur
    weightInput.addEventListener('blur', () => {
        editingTemplateHandle?.change((d: SessionTemplate) => {
            const parsedValue = parseFloat(weightInput.value.trim());
            if (isNaN(parsedValue)) {
                return;
            }
            d.exercises[exerciseIndex].sets[setIndex].weight = parsedValue;
        });
    });

    const weightUnit = document.createElement('span');
    weightUnit.className = 'set-input-unit';
    weightUnit.textContent = 'kg';

    weightGroup.append(weightLabel, weightInput, weightUnit);

    // Reps input section
    const repsGroup = document.createElement('div');
    repsGroup.className = 'set-input-group';

    const repsLabel = document.createElement('label');
    repsLabel.className = 'set-input-label';
    repsLabel.textContent = 'Reps:';

    const repsInput = document.createElement('input') as HTMLInputElement;
    repsInput.type = 'number';
    repsInput.className = 'set-input-field set-input-field--reps';
    repsInput.value = setTemplate.reps?.toString() || '';
    repsInput.placeholder = '8';

    repsGroup.append(repsLabel, repsInput);

    // Update reps on blur
    repsInput.addEventListener('blur', () => {
        editingTemplateHandle?.change((d: SessionTemplate) => {
            const parsedValue = parseInt(repsInput.value.trim());
            if (isNaN(parsedValue)) {
                return;
            }
            d.exercises[exerciseIndex].sets[setIndex].reps = parsedValue;
        });
    });

    // Duration input section
    const durationGroup = document.createElement('div');
    durationGroup.className = 'set-input-group';

    const durationLabel = document.createElement('label');
    durationLabel.className = 'set-input-label';
    durationLabel.textContent = '⏱️';

    const durationInput = document.createElement('input') as HTMLInputElement;
    durationInput.type = 'number';
    durationInput.className = 'set-input-field set-input-field--duration';
    durationInput.value = setTemplate.duration_seconds?.toString() || '';
    durationInput.placeholder = '30';

    // Update duration on blur
    durationInput.addEventListener('blur', () => {
        editingTemplateHandle?.change((d: SessionTemplate) => {
            const parsedValue = parseInt(durationInput.value.trim());
            if (isNaN(parsedValue)) {
                return;
            }
            d.exercises[exerciseIndex].sets[setIndex].duration_seconds = parsedValue;
        });
    });

    const durationUnit = document.createElement('span');
    durationUnit.className = 'set-input-unit';
    durationUnit.textContent = 'seconds';

    durationGroup.append(durationLabel, durationInput, durationUnit);

    // Add close button in top right corner
    const removeSetBtn = document.createElement('button');
    removeSetBtn.className = 'close-btn';
    removeSetBtn.textContent = '×';
    removeSetBtn.title = 'Remove set';
    removeSetBtn.onclick = () => removeSetTemplate(exerciseIndex, setIndex);

    // Assemble main row
    mainRow.append(
        weightGroup,
        repsGroup,
        durationGroup
    );

    // Create notes row
    const notesRow = document.createElement('div');
    notesRow.className = 'template-set-notes-row set-input-row';

    const notesGroup = document.createElement('div');
    notesGroup.className = 'set-input-group';

    const notesLabel = document.createElement('label');
    notesLabel.className = 'set-input-label';
    notesLabel.textContent = '📝';

    const notesInput = document.createElement('input') as HTMLInputElement;
    notesInput.type = 'text';
    notesInput.className = 'set-input-field set-input-field--notes';
    notesInput.value = setTemplate.notes || '';
    notesInput.placeholder = 'Optional notes...';

    notesGroup.append(notesLabel, notesInput);

    // Update notes on blur
    notesInput.addEventListener('blur', () => {
        editingTemplateHandle?.change((d: SessionTemplate) => {
            d.exercises[exerciseIndex].sets[setIndex].notes = notesInput.value.trim() || undefined;
        });
    });

    notesRow.append(notesGroup);

    // Assemble the complete set div
    setDiv.append(mainRow, notesRow, removeSetBtn);

    return setDiv;
}

// Supporting action functions that would be called by the buttons
function removeSetTemplate(exerciseIndex: number, setIndex: number): void {
    editingTemplateHandle?.change((d: SessionTemplate) => {
        d.exercises[exerciseIndex].sets.splice(setIndex, 1);
    });
}

function addExerciseToTemplate(exercise?: ExerciseTemplate): void {
    editingTemplateHandle?.change((d: SessionTemplate) => {
        d.exercises.push(
            exercise ? exercise : { name: "", sets: [{}] }
        )
    })
}

function addSetToExerciseTemplate(exerciseIndex: number, set?: SetTemplate): void {
    editingTemplateHandle?.change((d: SessionTemplate) => {
        d.exercises[exerciseIndex].sets.push(
            set ? set : {}
        )
    })
}

async function saveTemplate(): Promise<void> {
    const templateNameInput = document.getElementById('template-name-input') as HTMLInputElement;
    const templateName = templateNameInput.value.trim();

    if (!templateName) {
        alert('Please enter a template name');
        return;
    }

    const doc = await mainDocHandle!.doc();

    // Collect exercise data
    const exerciseDivs = document.querySelectorAll('.template-exercise');
    const exercises: ExerciseTemplate[] = Array.from(exerciseDivs).map((exerciseDiv) => {
        const nameInput = exerciseDiv.querySelector('.template-exercise-name') as HTMLInputElement;
        const exerciseName = nameInput.value.trim();
        // Collect set data
        const setDivs = exerciseDiv.querySelectorAll('.template-sets-list > div');
        const sets: SetTemplate[] = Array.from(setDivs).map((setDiv) => {
            const weightInput = setDiv.querySelector('.template-set-weight') as HTMLInputElement;
            const repsInput = setDiv.querySelector('.template-set-reps') as HTMLInputElement;
            const durationInput = setDiv.querySelector('.template-set-duration') as HTMLInputElement;
            const notesInput = setDiv.querySelector('.template-set-notes') as HTMLInputElement;

            const weight = parseFloat(weightInput.value) || undefined;
            const reps = parseInt(repsInput.value) || undefined;
            const duration = parseInt(durationInput.value) || undefined;
            const notes = notesInput.value.trim() || undefined;

            return {
                weight: weight,
                reps: reps,
                duration_seconds: duration,
                notes: notes,
            }
        });

        return {
            name: exerciseName,
            sets: sets
        };
    });

    // Create template document
    const templateHandle = repo.create<SessionTemplate>({
        name: templateName,
        createdBy: doc.userId,
        createdAt: new Date().toISOString(),
        exercises: exercises
    });

    // Add to main document
    mainDocHandle!.change((d: GymLog) => {
        if (!d.sessionTemplates) {
            d.sessionTemplates = [];
        }
        d.sessionTemplates.push(templateHandle.url);
    });

    alert(`Template "${templateName}" created successfully!`);
    stopEditingTemplate();
}


function renderParticipantsList(session: Session): HTMLSpanElement {
    const participantsList = document.createElement('span');
    participantsList.className = 'session-info-item';

    let participantsString = Object.entries(session.participants)
        .filter(([_, info]) => info.leftAt === null)
        .map(([_, info]) => `${info.displayName}${isActive(info) ? '' : `(left)`}`)
        .join(', ');

    participantsList.textContent = `Participants: ${participantsString}`;
    return participantsList;
}

function renderSessionInfo(session: Session): HTMLDivElement {
    const sessionInfoDiv = document.createElement('div');
    sessionInfoDiv.className = 'session-info-container';

    const startTimeSpan = document.createElement('span');
    const startedAt = new Date(session.startedAt);
    startTimeSpan.className = 'session-info-item';
    startTimeSpan.textContent = `Started: ${startedAt.toLocaleString()}`;

    sessionInfoDiv.append(renderParticipantsList(session), startTimeSpan);
    return sessionInfoDiv;
}

async function renderActiveSession(gymLog: GymLog, session: Session): Promise<void> {
    const activeSessionDiv = document.getElementById('active-session-div')! as HTMLDivElement;
    activeSessionDiv.style.display = 'block';
    activeSessionDiv.innerHTML = '';

    // Create header
    const header = document.createElement('div');
    header.id = 'active-session-header';
    header.style.cssText = 'display: flex; align-items: center; gap: 10px;';

    const title = document.createElement('h2');
    title.textContent = 'Current Session';

    const copyBtn = document.createElement('button');
    copyBtn.textContent = 'Copy Session Share URL';
    copyBtn.addEventListener('click', copySessionUrl);

    header.append(title, copyBtn);

    // Create session info
    const sessionInfo = renderSessionInfo(session);

    // Create main content based on session type
    let mainContent: HTMLDivElement;
    if (session.template) {
        const templateHandle = await repo.find<SessionTemplate>(session.template);
        const template = await templateHandle.doc();
        mainContent = renderTemplateBasedSessionContent(session, template, gymLog);
    } else {
        mainContent = renderFreeFormSessionContent(session, gymLog);
    }

    activeSessionDiv.append(header, sessionInfo, mainContent);
}

function renderTemplateBasedSessionContent(session: Session, template: SessionTemplate, gymLog: GymLog): HTMLDivElement {
    const contentDiv = document.createElement('div');

    // Template name display
    const templateInfo = document.createElement('div');
    templateInfo.innerHTML = `Template: <span>${template.name}</span>`;

    // Exercises container
    const exercisesContainer = document.createElement('div');

    template.exercises.forEach((exerciseTemplate) => {
        const exerciseDiv = document.createElement('div');
        exerciseDiv.className = 'template-exercise-container';
        exerciseDiv.style.cssText = 'margin: 20px 0; padding: 15px; border: 2px solid #ddd; border-radius: 8px; background: #f9f9f9;';

        const exerciseTitle = document.createElement('h3');
        exerciseTitle.textContent = exerciseTemplate.name;
        exerciseDiv.appendChild(exerciseTitle);

        const completedSets = session.exercises[exerciseTemplate.name]?.sets || [];

        exerciseTemplate.sets.forEach((setTemplate, setIndex) => {
            const setDiv = document.createElement('div');
            const setId = `${exerciseTemplate.name}-set-${setIndex}`;
            const isCompleted = setIndex < completedSets.length;

            setDiv.className = 'template-set';
            setDiv.style.cssText = `margin: 10px 0; padding: 15px; border: 1px solid ${isCompleted ? '#28a745' : '#ccc'}; border-radius: 5px; background: ${isCompleted ? '#d4edda' : 'white'};`;

            if (!isCompleted) {
                // Single container for checkbox + inputs
                const mainContainer = document.createElement('div');
                mainContainer.style.cssText = 'display: flex; align-items: center; gap: 15px;';

                // Checkbox on the left
                const checkbox = document.createElement('input');
                checkbox.type = 'checkbox';
                checkbox.id = `checkbox-${setId}`;
                checkbox.checked = false;
                checkbox.style.cssText = 'transform: scale(1.5); flex-shrink: 0;';
                checkbox.addEventListener('change', () => handleTemplatedSetLog(setId, checkbox.checked));

                // Inputs container on the right
                const inputsContainer = document.createElement('div');
                inputsContainer.style.cssText = 'display: flex; gap: 15px; align-items: center; flex-wrap: wrap;';

                if (setTemplate.weight) {
                    inputsContainer.appendChild(createSetInput('weight', setId, setTemplate.weight, 'kg', 'number', 80));
                }

                if (setTemplate.reps) {
                    inputsContainer.appendChild(createSetInput('reps', setId, setTemplate.reps, '', 'number', 60));
                }

                if (setTemplate.duration_seconds) {
                    inputsContainer.appendChild(createSetInput('duration', setId, Math.floor(setTemplate.duration_seconds / 60), 'minutes', 'number', 80));
                }

                inputsContainer.appendChild(createSetInput('notes', setId, setTemplate.notes || '', '', 'text', 200, 'Optional notes...'));

                const performerContainer = document.createElement('div');
                const performerLabel = document.createElement('label');
                performerLabel.textContent = 'Performed by:';
                const performerSelect = document.createElement('select');
                performerSelect.id = `performer-${setId}`;
                performerSelect.style.marginLeft = '5px';
                performerSelect.append(...generateParticipantOptions(session, gymLog.userId));
                performerContainer.append(performerLabel, performerSelect);

                inputsContainer.appendChild(performerContainer);

                // Combine checkbox and inputs
                mainContainer.append(checkbox, inputsContainer);
                setDiv.appendChild(mainContainer);
            } else {
                // For completed sets, same layout
                const mainContainer = document.createElement('div');
                mainContainer.style.cssText = 'display: flex; align-items: center; gap: 15px;';

                const checkbox = document.createElement('input');
                checkbox.type = 'checkbox';
                checkbox.checked = true;
                checkbox.disabled = true;
                checkbox.style.cssText = 'transform: scale(1.5); flex-shrink: 0;';

                const completedInfo = document.createElement('div');
                completedInfo.style.cssText = 'color: #6c757d; font-style: italic;';
                completedInfo.innerHTML = `
        Completed: ${formatCompletedSet(completedSets[setIndex])}
        by ${session.participants[completedSets[setIndex].performedBy]?.displayName}
        at ${new Date(completedSets[setIndex].loggedAt).toLocaleTimeString()}
    `;

                mainContainer.append(checkbox, completedInfo);
                setDiv.appendChild(mainContainer);
            }

            exerciseDiv.appendChild(setDiv);
        });

        exercisesContainer.appendChild(exerciseDiv);
    });

    const completeButton = document.createElement('button');
    completeButton.textContent = 'Complete Session';
    completeButton.className = 'ok-btn';
    completeButton.addEventListener('click', completeSession);

    contentDiv.append(templateInfo, exercisesContainer, completeButton);
    return contentDiv;
}

function createSetInput(type: string, setId: string, value: any, unit: string, inputType: string, width: number, placeholder?: string): HTMLDivElement {
    const container = document.createElement('div');
    container.className = 'set-input-group';

    const label = document.createElement('label');
    label.className = 'set-input-label';
    label.textContent = type.charAt(0).toUpperCase() + type.slice(1) + ':';

    const input = document.createElement('input');
    input.type = inputType;
    input.id = `${type}-${setId}`;
    input.className = `set-input-field set-input-field--${type}`;
    input.value = value?.toString() || '';
    if (placeholder) input.placeholder = placeholder;

    container.appendChild(label);
    container.appendChild(input);

    if (unit) {
        const unitSpan = document.createElement('span');
        unitSpan.className = 'set-input-unit';
        unitSpan.textContent = unit;
        container.appendChild(unitSpan);
    }

    return container;
}


function renderFreeFormSessionContent(session: Session, gymLog: GymLog): HTMLDivElement {
    const contentDiv = document.createElement('div');

    // Log set form
    const logSetSection = document.createElement('div');

    const form = document.createElement('div');
    form.className = 'container';

    // Exercise input with datalist
    const exerciseLabel = document.createElement('label');
    exerciseLabel.textContent = 'Exercise:';

    const exerciseNameInput = document.createElement('input');
    exerciseNameInput.type = 'text';
    exerciseNameInput.id = 'set-exercise';
    exerciseNameInput.placeholder = 'Start typing exercise name...';
    exerciseNameInput.setAttribute('list', 'exercise-suggestions');

    const exerciseDatalist = document.createElement('datalist');
    exerciseDatalist.id = 'exercise-suggestions';

    // Populate exercise suggestions
    knownExerciseNames.forEach(exerciseName => {
        const option = document.createElement('option');
        option.value = exerciseName;
        exerciseDatalist.appendChild(option);
    });

    const exerciseRow = document.createElement('div');
    exerciseRow.className = 'form-row';
    exerciseRow.append(exerciseLabel, exerciseNameInput, exerciseDatalist);

    // Set inputs in compact horizontal layout
    const setInputsRow = document.createElement('div');
    setInputsRow.className = 'set-input-row';

    // Weight input group
    const weightGroup = document.createElement('div');
    weightGroup.className = 'set-input-group';
    const weightLabel = document.createElement('label');
    weightLabel.className = 'set-input-label';
    weightLabel.textContent = 'Weight:';
    const weightInput = document.createElement('input');
    weightInput.type = 'number';
    weightInput.className = 'set-input-field set-input-field--weight';
    weightInput.id = 'set-weight';
    weightInput.step = '0.5';
    const weightUnitSelect = document.createElement('select');
    weightUnitSelect.className = 'set-input-select';
    weightUnitSelect.id = 'weight-unit';
    weightUnitSelect.innerHTML = '<option value="kg">kg</option><option value="lb">lb</option>';
    weightGroup.append(weightLabel, weightInput, weightUnitSelect);

    // Reps input group
    const repsGroup = document.createElement('div');
    repsGroup.className = 'set-input-group';
    const repsLabel = document.createElement('label');
    repsLabel.className = 'set-input-label';
    repsLabel.textContent = 'Reps:';
    const repsInput = document.createElement('input');
    repsInput.type = 'number';
    repsInput.className = 'set-input-field set-input-field--reps';
    repsInput.id = 'set-reps';
    repsGroup.append(repsLabel, repsInput);

    // Duration input group
    const durationGroup = document.createElement('div');
    durationGroup.className = 'set-input-group';
    const durationLabel = document.createElement('label');
    durationLabel.className = 'set-input-label';
    durationLabel.textContent = '⏱️';
    const durationInput = document.createElement('input');
    durationInput.type = 'number';
    durationInput.className = 'set-input-field set-input-field--duration';
    durationInput.id = 'set-duration';
    const durationUnitSelect = document.createElement('select');
    durationUnitSelect.className = 'set-input-select';
    durationUnitSelect.id = 'duration-unit';
    durationUnitSelect.innerHTML = '<option value="s">seconds</option><option value="m" selected>minutes</option><option value="h">hours</option>';
    durationGroup.append(durationLabel, durationInput, durationUnitSelect);

    setInputsRow.append(weightGroup, repsGroup, durationGroup);

    // Notes input row
    const notesRow = document.createElement('div');
    notesRow.className = 'set-input-row';
    const notesGroup = document.createElement('div');
    notesGroup.className = 'set-input-group';
    const notesLabel = document.createElement('label');
    notesLabel.className = 'set-input-label';
    notesLabel.textContent = '📝';
    const notesInput = document.createElement('input');
    notesInput.type = 'text';
    notesInput.className = 'set-input-field set-input-field--notes';
    notesInput.id = 'set-notes';
    notesInput.placeholder = 'Optional notes...';
    notesGroup.append(notesLabel, notesInput);
    notesRow.append(notesGroup);

    // Performed by dropdown
    const performedByRow = createFormRow();
    const performedByLabel = document.createElement('label');
    performedByLabel.textContent = 'Performed by:';
    const performedBySelect = document.createElement('select');
    performedBySelect.className = 'set-input-select';
    performedBySelect.id = 'set-performed-by';
    const participantOptions = generateParticipantOptions(session, gymLog.userId);
    performedBySelect.append(...participantOptions);
    performedByRow.append(performedByLabel, performedBySelect);
    if (participantOptions.length === 1) {
        performedByRow.style.display = 'none';
    }

    const logSetButton = document.createElement('button');
    logSetButton.textContent = 'Log Set';
    logSetButton.addEventListener('click', handleFreeFormSetLog);

    form.append(exerciseRow, setInputsRow, notesRow, performedByRow, logSetButton);

    logSetSection.append(form);


    const completeButton = document.createElement('button');
    completeButton.textContent = 'Done';
    completeButton.style.background = '#28a745';
    completeButton.addEventListener('click', completeSession);

    // Exercises display
    const completedExercisesContainer = document.createElement('div');
    Object.entries(session.exercises).forEach(([exerciseName, exerciseData]) => {
        completedExercisesContainer.appendChild(renderExerciseDisplay(exerciseName, exerciseData, session));
    });

    contentDiv.append(logSetSection, completeButton, completedExercisesContainer,);
    return contentDiv;
}

function renderExerciseDisplay(exerciseName: string, exerciseData: Exercise, session: Session): HTMLDivElement {
    const exerciseDiv = document.createElement('div');
    exerciseDiv.className = 'exercise';

    const exerciseTitle = document.createElement('h3');
    exerciseTitle.className = 'container-header';
    exerciseTitle.textContent = exerciseName;
    exerciseDiv.appendChild(exerciseTitle);

    exerciseData.sets.forEach((set, index) => {
        const setDiv = document.createElement('div');
        setDiv.className = 'set';

        const setInfo = formatCompletedSet(set);
        const performedByName = session.participants[set.performedBy].displayName;
        const loggedByName = session.participants[set.loggedBy].displayName;
        const performedInfo = performedByName && performedByName !== loggedByName
            ? ` (logged by ${loggedByName}) `
            : '';

        const setInfoSpan = document.createElement('span');
        setInfoSpan.textContent = `Set ${index + 1}: ${setInfo}${performedInfo}`;

        const timeInfoSpan = document.createElement('span');
        timeInfoSpan.textContent = `${performedByName} @ ${new Date(set.loggedAt).toLocaleTimeString()}`;

        setDiv.append(setInfoSpan, timeInfoSpan);

        if (set.notes) {
            const notesDiv = document.createElement('div');
            notesDiv.style.cssText = 'font-style: italic; color: #666; margin-left: 10px;';
            notesDiv.textContent = `Notes: ${set.notes}`;
            setDiv.appendChild(notesDiv);
        }

        exerciseDiv.appendChild(setDiv);
    });

    return exerciseDiv;
}

async function handleTemplatedSetLog(setId: string, isChecked: boolean): Promise<void> {
    if (!isChecked) return;

    const [exerciseName] = setId.split('-');

    const weightInput = document.getElementById(`weight-${setId}`) as HTMLInputElement;
    const repsInput = document.getElementById(`reps-${setId}`) as HTMLInputElement;
    const durationInput = document.getElementById(`duration-${setId}`) as HTMLInputElement;
    const notesInput = document.getElementById(`notes-${setId}`) as HTMLInputElement;
    const performerSelect = document.getElementById(`performer-${setId}`) as HTMLSelectElement;

    const weight = weightInput ? parseFloat(weightInput.value) || undefined : undefined;
    const reps = repsInput ? parseInt(repsInput.value) || undefined : undefined;
    const duration = durationInput ? parseFloat(durationInput.value) * 60 || undefined : undefined;
    const notes = notesInput ? notesInput.value.trim() || undefined : undefined;
    const performedBy = performerSelect ? performerSelect.value : '';

    if (!weight && !reps && !duration) {
        alert("Enter at least weight, reps, or duration!");
        const checkbox = document.getElementById(`checkbox-${setId}`) as HTMLInputElement;
        checkbox.checked = false;
        return;
    }

    const doc = await mainDocHandle!.doc();

    const setData: ExerciseSet = {
        loggedAt: new Date().toISOString(),
        loggedBy: doc.userId,
        performedBy: performedBy || doc.userId
    };

    if (weight) setData.weight_kg = weight;
    if (reps) setData.reps = reps;
    if (duration) setData.duration_seconds = duration;
    if (notes) setData.notes = notes;

    sessionHandle!.change((d: Session) => {
        if (!d.exercises[exerciseName]) {
            d.exercises[exerciseName] = { sets: [] };
        }
        d.exercises[exerciseName].sets.push(setData);
    });
}

async function handleFreeFormSetLog(): Promise<void> {
    const exerciseInput = document.getElementById('set-exercise') as HTMLInputElement;
    const exerciseName = exerciseInput.value.trim();

    if (!exerciseName) {
        alert("Please enter an exercise name!");
        return;
    }

    const weightInput = document.getElementById('set-weight') as HTMLInputElement;
    const weightUnitSelect = document.getElementById('weight-unit') as HTMLSelectElement;
    const repsInput = document.getElementById('set-reps') as HTMLInputElement;
    const durationInput = document.getElementById('set-duration') as HTMLInputElement;
    const durationUnitSelect = document.getElementById('duration-unit') as HTMLSelectElement;
    const notesInput = document.getElementById('set-notes') as HTMLInputElement;
    const performerSelect = document.getElementById('set-performed-by') as HTMLSelectElement;

    const weightValue = parseFloat(weightInput.value);
    const weightUnit = weightUnitSelect.value;
    const reps = parseInt(repsInput.value) || undefined;
    const durationValue = parseFloat(durationInput.value);
    const durationUnit = durationUnitSelect.value;
    const notes = notesInput.value.trim() || undefined;
    const performedBy = performerSelect.value;

    // Convert to SI units
    const weight = weightValue ? convertWeightToKg(weightValue, weightUnit) : undefined;
    const duration = durationValue ? convertDurationToSeconds(durationValue, durationUnit) : undefined;

    if (!weight && !reps && !duration) {
        alert("Enter at least weight, reps, or duration!");
        return;
    }

    const doc = await mainDocHandle!.doc();

    const setData: ExerciseSet = {
        loggedAt: new Date().toISOString(),
        loggedBy: doc.userId,
        performedBy: performedBy || doc.userId
    };

    if (weight) setData.weight_kg = weight;
    if (reps) setData.reps = reps;
    if (duration) setData.duration_seconds = duration;
    if (notes) setData.notes = notes;

    sessionHandle!.change((d: Session) => {
        if (!d.exercises[exerciseName]) {
            d.exercises[exerciseName] = { sets: [] };
        }
        d.exercises[exerciseName].sets.push(setData);
    });
}


function renderLoadingScreen(message: string = 'Loading your gym data...'): void {
    const loadingScreen = document.getElementById('loading-screen');

    if (loadingScreen) {
        loadingScreen.innerHTML = `
            <h2>Loading...</h2>
            <p>${message}</p>
            <div style="margin: 20px 0;">⏳ This may take a moment...</div>
        `;
        loadingScreen.style.display = 'block';
    }
}

async function showDebugInfo(): Promise<void> {
    let debugInfo: any = {};

    if (mainDocHandle) {
        debugInfo.mainDocument = await mainDocHandle.doc();
        debugInfo.mainDocumentUrl = mainDocHandle.url;
    }

    if (sessionHandle) {
        debugInfo.currentSession = await sessionHandle.doc();
        debugInfo.currentSessionUrl = sessionHandle.url;

        if (debugInfo.currentSession.template) {
            const templateHandle = await repo.find<SessionTemplate>(debugInfo.currentSession.template);
            debugInfo.currentTemplate = await templateHandle.doc();
        }
    }

    if (Object.keys(debugInfo).length === 0) {
        const debugOutput = document.getElementById('debug-output') as HTMLElement;
        debugOutput.textContent = 'No documents loaded';
        return;
    }

    const debugOutput = document.getElementById('debug-output') as HTMLElement;
    debugOutput.textContent = JSON.stringify(debugInfo, null, 2);
}

function copyMainDocumentUrl(): void {
    if (!mainDocHandle) {
        alert('No document loaded');
        return;
    }

    const url = mainDocHandle.url;
    navigator.clipboard.writeText(url).then(() => {
        alert('Document URL copied to clipboard!');
    }).catch((_err: unknown) => {
        // Fallback for browsers that don't support clipboard API
        prompt('Copy this document URL:', url);
    });
}

function clearData(): void {
    if (confirm("This will log you out and clear all local data. Are you sure?")) {
        if (mainDocHandle) {
            localStorage.removeItem(MAIN_DOC_URL_KEY);
        }

        sessionHandle = null;
        mainDocHandle = null;
        render();
    }
}

async function createTemplate(): Promise<void> {
    editingTemplateHandle = repo.create<SessionTemplate>();
    editingTemplateHandle.change((d: SessionTemplate) => {
        d.name = "";
        d.exercises = [];
        d.createdBy = "";
        d.createdAt = new Date().toISOString();
    });
    editingTemplateHandle.on('change', (_change: { doc: SessionTemplate }) => {
        console.log('Session template changed, re-rendering');
        render();
    });

    mainDocHandle!.change((d: GymLog) => {
        d.sessionTemplates.push(editingTemplateHandle!.url)
    })
}

async function editSessionTemplate(url: AutomergeUrl): Promise<void> {
    editingTemplateHandle = await repo.find<SessionTemplate>(url);
    render();
}

function removeSessionTemplate(url: AutomergeUrl) {
    mainDocHandle?.change((d: GymLog) => {
        d.sessionTemplates = d.sessionTemplates.filter(templateUrl => templateUrl !== url);
    })
}

function stopEditingTemplate(): void {
    editingTemplateHandle = null;
    render();
}

async function renderTemplateList(gymLog: GymLog): Promise<HTMLDivElement> {
    const templateListDiv = document.createElement('div');
    templateListDiv.id = 'template-list';

    if (gymLog.sessionTemplates.length == 0) {
        templateListDiv.innerHTML = '<div style="color: #666; font-style: italic;">No templates created yet</div>';
        return templateListDiv;
    }

    const templateDivs = await Promise.all(gymLog.sessionTemplates.map(async (templateUrl) => {
        try {
            const templateHandle = await repo.find<SessionTemplate>(templateUrl);
            const template = await templateHandle.doc();

            const templateDiv = document.createElement('div');
            templateDiv.style.cssText = 'margin: 10px 0; padding: 10px; border: 1px solid #ccc; border-radius: 5px;';
            templateDiv.innerHTML = `
                    <div style="font-weight: bold;">${template.name}</div>
                    <div style="font-size: 0.9em; color: #666;">
                        ${template.exercises.length} exercises
                        • Created ${new Date(template.createdAt).toLocaleString()}
                    </div>
                    <button onclick="startSessionFromTemplate('${templateUrl}')" style="margin-top: 5px;">Start Session</button>
                    <button onclick="editSessionTemplate('${templateUrl}')" style="margin-top: 5px;">Edit Plan</button>
                    <button onclick="copyTemplateUrl('${templateUrl}')" style="margin-left: 10px;">Copy URL</button>
                    <button onclick="removeSessionTemplate('${templateUrl}')" style="margin-left: 10px;">Remove</button>
                `;
            templateDiv.dataset.createdAt = template.createdAt;
            return templateDiv;
        } catch (error) {
            console.error('Error loading template:', error);
            return null;
        }
    }));

    templateListDiv.append(...templateDivs
        .filter((div): div is HTMLDivElement => div !== null)
        .sort((a, b) => {
            const aDate = a.dataset.createdAt || '';
            const bDate = b.dataset.createdAt || '';
            return new Date(bDate).getTime() - new Date(aDate).getTime(); // Most recent first
        }))
    return templateListDiv;
}

async function renderCompletedSessionList(gymLog: GymLog): Promise<HTMLDivElement> {
    const completedSessionList = document.createElement('div');
    completedSessionList.id = 'completed-session-list';

    const sessionDivs = await Promise.all(
        Object.values(gymLog.completedSessions).map(async (sessionUrl) => {
            try {
                const sessionHandle = await repo.find<Session>(sessionUrl);
                const session = await sessionHandle.doc();
                if (!session) return null;
                return renderCompletedSession(session);

            } catch (error) {
                console.warn('Failed to load session:', sessionUrl, error);
                return null;
            }
        }));

    completedSessionList.append(...sessionDivs
        .filter((div): div is HTMLDivElement => div !== null)
        .sort((a, b) => {
            const aDate = a.dataset.createdAt || '';
            const bDate = b.dataset.createdAt || '';
            return new Date(bDate).getTime() - new Date(aDate).getTime(); // Most recent first
        }))
    return completedSessionList;
}

function renderCompletedSession(session: Session): HTMLDivElement {
    const sessionDiv = document.createElement('div');
    sessionDiv.className = 'completed-session';
    sessionDiv.dataset.createdAt = session.startedAt;
    sessionDiv.style.cssText = 'margin: 10px 0; padding: 15px; border: 1px solid #ddd; border-radius: 5px; background: #f9f9f9;';

    // Create session content
    const date = document.createElement('h4');
    date.style.color = '#666';
    date.textContent = `${new Date(session.startedAt).toLocaleString()} (${Object.values(session.participants).map(p => p.displayName).join(', ')})`;

    const exerciseDetailsList = document.createElement('details');
    exerciseDetailsList.ontoggle = () => {
        if (!exerciseDetailsList.open) {
            return;
        }
        const exerciseDivs = Object.entries(session.exercises).map(([name, exercise]): HTMLDivElement => {
            return renderExerciseDisplay(name, exercise, session);
        })
        // Guard against multiple insertion on repeated toggle by clearing and re-rendering
        exerciseDetailsList.innerHTML = '';
        exerciseDetailsList.append(...exerciseDivs)
    };
    const exerciseSummary = document.createElement('summary');
    exerciseSummary.innerHTML = `${Object.keys(session.exercises).length} Exercises`
    exerciseDetailsList.append(exerciseSummary);

    sessionDiv.append(date, exerciseDetailsList);
    return sessionDiv;
}

async function loadTemplateFromUrlPrompt(): Promise<void> {
    const templateUrlInput = prompt("Enter Plan URL", "automerge:...");
    if (!templateUrlInput) {
        return;
    }

    const templateUrl = templateUrlInput.trim();
    if (!isValidAutomergeUrl(templateUrl)) {
        alert('Please enter a valid template URL');
        return;
    }

    mainDocHandle!.change((d: GymLog) => {
        if (!d.sessionTemplates) {
            d.sessionTemplates = [];
        }
        if (!d.sessionTemplates.includes(templateUrl)) {
            d.sessionTemplates.push(templateUrl);
        }
    });
}

async function startSessionFromTemplate(templateUrl: AutomergeUrl): Promise<void> {
    const doc = await mainDocHandle!.doc();
    const now = new Date().toISOString();

    sessionHandle = repo.create<Session>({
        participants: {
            [doc.userId]: {
                displayName: doc.displayName,
                joinedAt: now,
                leftAt: null
            }
        },
        exercises: {},
        startedAt: now,
        template: templateUrl,
    });

    registerSession(sessionHandle);
}

function copyTemplateUrl(templateUrl: string): void {
    navigator.clipboard.writeText(templateUrl).then(() => {
        alert('Template URL copied to clipboard!');
    }).catch((_err: unknown) => {
        prompt('Copy this template URL:', templateUrl);
    });
}

// Common set formatting functionality
interface SetDisplayData {
    weight?: number;
    reps?: number;
    duration_seconds?: number;
}

function formatSetInfo(setData: SetDisplayData): string {
    const parts: string[] = [];

    if (setData.weight) {
        parts.push(`${setData.weight.toFixed(1)}kg`);
    }

    if (setData.reps) {
        parts.push(`${setData.reps} reps`);
    }

    if (setData.duration_seconds) {
        const seconds = setData.duration_seconds;
        if (seconds >= 3600) {
            const hours = Math.floor(seconds / 3600);
            const mins = Math.floor((seconds % 3600) / 60);
            const secs = seconds % 60;
            parts.push(`${hours}h ${mins}m ${secs}s`);
        } else if (seconds >= 60) {
            const mins = Math.floor(seconds / 60);
            const secs = seconds % 60;
            parts.push(`${mins}m ${secs}s`);
        } else {
            parts.push(`${seconds}s`);
        }
    }

    return parts.join(' × ');
}

// Common session rendering utilities
function generateParticipantOptions(sessionDoc: Session, currentUserId: string): HTMLOptionElement[] {
    return Object.entries(sessionDoc.participants).filter(([_, info]) => isActive(info))
        .map(([userId, info]): HTMLOptionElement => {
            const option = document.createElement('option');
            option.value = userId;
            option.textContent = info.displayName;
            if (userId === currentUserId) {
                option.selected = true;
            }
            return option;
        });
}

function formatTemplateSetInfo(setTemplate: SetTemplate): string {
    return formatSetInfo({
        weight: setTemplate.weight,
        reps: setTemplate.reps,
        duration_seconds: setTemplate.duration_seconds
    });
}

function formatCompletedSet(completedSet: ExerciseSet): string {
    return formatSetInfo({
        weight: completedSet.weight_kg,
        reps: completedSet.reps,
        duration_seconds: completedSet.duration_seconds
    });
}


// Make functions globally available for onclick handlers
window.loadExistingDocument = loadExistingDocument;
window.createNewDocument = createNewDocument;
window.startNewSession = startNewSession;
window.joinSessionFromUrlPrompt = joinSessionFromUrlPrompt;
window.clearData = clearData;
window.completeSession = completeSession;
window.copySessionUrl = copySessionUrl;
window.copyMainDocumentUrl = copyMainDocumentUrl;
window.createTemplate = createTemplate;
window.removeSessionTemplate = removeSessionTemplate;
window.editSessionTemplate = editSessionTemplate;
window.stopEditingTemplate = stopEditingTemplate;
window.addExerciseToTemplate = addExerciseToTemplate;
window.saveTemplate = saveTemplate;
window.loadTemplateFromUrlPrompt = loadTemplateFromUrlPrompt;
window.startSessionFromTemplate = startSessionFromTemplate;
window.addSetToExerciseTemplate = addSetToExerciseTemplate;
window.copyTemplateUrl = copyTemplateUrl;

