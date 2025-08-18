import * as Automerge from "@automerge/automerge";
import { DocHandle, AutomergeUrl, isValidAutomergeUrl, Repo } from "@automerge/automerge-repo";
import { WebSocketClientAdapter } from "@automerge/automerge-repo-network-websocket"
import { IndexedDBStorageAdapter } from "@automerge/automerge-repo-storage-indexeddb"

import Sortable from 'sortablejs';

interface ExerciseSet {
    loggedAt?: string;
    loggedBy?: string;
    performedBy?: string;
    weight_kg?: number;
    reps?: number;
    duration_seconds?: number;
    notes?: string;
}

interface Exercise {
    name: string;
    sets: ExerciseSet[];
    notes?: string;
}

interface ParticipantInfo {
    displayName: string;
    joinedAt: string;
    leftAt: string | null;  // null = still active
}

interface Session {
    name: string;
    participants: Record<string, ParticipantInfo>; // userId -> info
    exercises: Exercise[];
    startedAt: string;
    createdBy: string; // userid
    completedAt?: string;
    template: AutomergeUrl | null;
}

interface GymLog {
    userId: string;
    displayName: string;
    currentSessionUrl: AutomergeUrl | null;
    completedSessions: AutomergeUrl[];
    createdAt: string;
    sessionTemplates: AutomergeUrl[];
}

interface SetLogFormElements {
    exercise: HTMLInputElement;
    weight: HTMLInputElement;
    weightUnit: HTMLSelectElement;
    reps: HTMLInputElement;
    duration: HTMLInputElement;
    durationUnit: HTMLSelectElement;
    notes: HTMLInputElement;
    performedBy: HTMLSelectElement;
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
        editSession: (handle: DocHandle<Session>) => void;
        stopEditingTemplate: () => void;
        addExerciseToTemplate: (sessionHandle: DocHandle<Session>, exercise?: Exercise) => void;
        loadTemplateFromUrlPrompt: () => void;
        startSessionFromTemplate: (templateUrl: AutomergeUrl) => void;
        copyTemplateUrl: (templateUrl: string) => void;
    }
}

const repo = new Repo({
    network: [new WebSocketClientAdapter("wss://sync.automerge.org")],
    storage: new IndexedDBStorageAdapter(),
});

let mainDocHandle: DocHandle<GymLog> | null = null;
let activeSessionHandle: DocHandle<Session> | null = null;
let editingSessionHandle: DocHandle<Session> | null = null;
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
    if (activeSessionHandle) {
        const url = activeSessionHandle.url;
        navigator.clipboard.writeText(url).then(() => {
            alert('Session URL copied to clipboard! Share this with your gym buddy.');
        }).catch((_err: unknown) => {
            prompt('Copy this URL to share the session:', url);
        });
    }
}

async function startFreeformSession(): Promise<void> {
    const doc: GymLog = await mainDocHandle!.doc();
    const now = new Date().toISOString();
    activeSessionHandle = repo.create<Session>({
        name: "Freeform",
        participants: {
            [doc.userId]: {
                displayName: doc.displayName,
                joinedAt: now,
                leftAt: null
            }
        },
        exercises: [],
        startedAt: now,
        createdBy: doc.userId,
        template: null,
    });
    registerSession(activeSessionHandle);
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

    activeSessionHandle = await repo.find<Session>(sessionUrl);
    activeSessionHandle.change((d: Session) => {
        d.participants[doc.userId] = {
            displayName: doc.displayName,
            joinedAt: new Date().toISOString(),
            leftAt: null
        };
    })
    registerSession(activeSessionHandle)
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
    if (!activeSessionHandle || !mainDocHandle) return;

    // Store in variable, because null check expires during await
    const sessionUrl: AutomergeUrl = activeSessionHandle.url;
    const mainDoc: GymLog = await mainDocHandle.doc();
    const now: string = new Date().toISOString();

    activeSessionHandle.change((d: Session) => {
        d.participants[mainDoc.userId].leftAt = now;
    })

    mainDocHandle.change((d: GymLog) => {
        d.completedSessions.push(sessionUrl)
        d.currentSessionUrl = null
    });

    activeSessionHandle = null;
    console.log('Session completed and archived');
}

async function getKnownExercises(mainDoc: GymLog, sessionDoc: Session | null): Promise<string[]> {
    const exerciseNames = new Set<string>();

    const allUrls = [
        ...(mainDoc.completedSessions ? Object.values(mainDoc.completedSessions) : []),
        ...(mainDoc.sessionTemplates || [])
    ];

    const allExerciseNames = await Promise.all(allUrls.map(async (sessionUrl) => {
        try {
            const sessionHandle = await repo.find<Session>(sessionUrl);
            const session = await sessionHandle.doc();
            return session.exercises.map(exercise => exercise.name);
        } catch (error) {
            console.warn('Failed to load session:', sessionUrl, error);
            return [];
        }
    }));

    allExerciseNames.flat().forEach(name => {
        exerciseNames.add(name);
    });

    if (sessionDoc) {
        sessionDoc.exercises.forEach(exercise => {
            exerciseNames.add(exercise.name);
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
    const sessionDoc: Session | null = activeSessionHandle?.isReady() ? await activeSessionHandle.doc() : null;

    // Update derived state
    knownExerciseNames = await getKnownExercises(gymLog, sessionDoc);

    document.getElementById('current-user')!.textContent = gymLog.displayName;

    if (editingSessionHandle) {
        renderSessionEditor(editingSessionHandle);
        return;
    }

    if (activeSessionHandle) {
        await renderActiveSession(gymLog, activeSessionHandle);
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
    newButton.onclick = () => startFreeformSession();

    // Create Join button
    const joinButton = document.createElement('button');
    joinButton.textContent = 'Join...';
    joinButton.onclick = () => joinSessionFromUrlPrompt();

    container.append(header, newButton, joinButton)

    // Create details element for completed sessions
    if (gymLog.completedSessions.length > 1) {
        const details = document.createElement('details');
        details.ontoggle = async () => {
            if (!details.open) { return; }
            // Protect against multiple append
            if (details.dataset.loaded === 'true') return;

            const completedSessionList = await renderCompletedSessionList(gymLog);
            details.appendChild(completedSessionList);

            details.dataset.loaded = 'true';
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

    const header = document.createElement('h3');
    header.className = 'container-header';
    header.textContent = 'Session Plans';

    const createButton = document.createElement('button');
    createButton.textContent = 'Create New Plan';
    createButton.onclick = () => {
        const templateHandle = createTemplate();
        addExerciseToTemplate(templateHandle); // Add one default exercise
        editSession(templateHandle)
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
            if (!details.open) { return; }
            // Protect against multiple append
            if (details.dataset.loaded === 'true') return;

            const templateList = await renderTemplateList(gymLog);
            details.appendChild(templateList)

            details.dataset.loaded = 'true'; // Mark as loaded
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

function renderSessionEditor(sessionHandle: DocHandle<Session>) {
    let templateEditor = document.getElementById('template-editor') as HTMLDivElement;
    templateEditor.style.display = 'block';

    templateEditor.innerHTML = ""

    const session = sessionHandle.doc();

    // Create header
    const headerRow = createFormRow();
    const header = document.createElement('label');
    header.className = 'container-header';
    header.textContent = 'Edit Plan';

    const nameInput = document.createElement('input') as HTMLInputElement;
    nameInput.type = 'text';
    nameInput.id = 'template-name-input';
    nameInput.value = session.name;
    nameInput.placeholder = 'Push Day';
    nameInput.addEventListener('blur', () => {
        editingSessionHandle?.change((d: Session) => {
            d.name = nameInput.value;
        });
    });

    headerRow.append(header, nameInput);

    // Create exercises container
    const exercisesBuilder = document.createElement('div');
    exercisesBuilder.id = 'template-exercises-builder';

    session.exercises.forEach((exerciseTemplate, index) => {
        exercisesBuilder.appendChild(renderExerciseEditor(sessionHandle, exerciseTemplate, index));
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

            editingSessionHandle?.change((d: Session) => {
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
    addExerciseBtn.onclick = () => addExerciseToTemplate(sessionHandle);

    const saveBtn = document.createElement('button');
    saveBtn.textContent = 'Done';
    saveBtn.className = "ok-btn";
    saveBtn.onclick = () => stopEditingSession();

    actionsRow.append(addExerciseBtn, saveBtn);

    // Assemble the editor
    templateEditor.append(headerRow, exercisesBuilder, actionsRow);
}

function renderExerciseEditor(sessionHandle: DocHandle<Session>, exercise: Exercise, exerciseIndex: number): HTMLDivElement {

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
        sessionHandle.change((d: Session) => {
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
    removeButton.onclick = () => {
        sessionHandle.change((d) => {
            d.exercises.splice(exerciseIndex, 1);
        })
    }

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
        setsListDiv.appendChild(renderSetEditor(sessionHandle, setTemplate, exerciseIndex, setIndex));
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

            sessionHandle.change((d: Session) => {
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
    addSetButton.onclick = () => addSetToExerciseTemplate(sessionHandle, exerciseIndex);

    setsContainerDiv.append(setsLabel, setsListDiv, addSetButton);

    exerciseDiv.append(exerciseHeader, setsContainerDiv, removeButton);
    return exerciseDiv
}

function renderSetEditor(sessionHandle: DocHandle<Session>, set: ExerciseSet, exerciseIndex: number, setIndex: number): HTMLDivElement {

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
    weightInput.value = set.weight_kg?.toString() || '';
    weightInput.placeholder = '80';

    // Update weight on blur
    weightInput.addEventListener('blur', () => {
        sessionHandle.change((d: Session) => {
            const parsedValue = parseFloat(weightInput.value.trim());
            if (isNaN(parsedValue)) {
                return;
            }
            d.exercises[exerciseIndex].sets[setIndex].weight_kg = parsedValue;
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
    repsInput.value = set.reps?.toString() || '';
    repsInput.placeholder = '8';

    repsGroup.append(repsLabel, repsInput);

    // Update reps on blur
    repsInput.addEventListener('blur', () => {
        sessionHandle.change((d: Session) => {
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
    durationInput.value = set.duration_seconds?.toString() || '';
    durationInput.placeholder = '30';

    // Update duration on blur
    durationInput.addEventListener('blur', () => {
        sessionHandle.change((d: Session) => {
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
    removeSetBtn.onclick = () => {
        sessionHandle.change((d: Session) => {
            d.exercises[exerciseIndex].sets.splice(setIndex, 1);
        });
    }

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
    notesInput.value = set.notes || '';
    notesInput.placeholder = 'Optional notes...';

    notesGroup.append(notesLabel, notesInput);

    // Update notes on blur
    notesInput.addEventListener('blur', () => {
        editingSessionHandle?.change((d: Session) => {
            d.exercises[exerciseIndex].sets[setIndex].notes = notesInput.value.trim() || undefined;
        });
    });

    notesRow.append(notesGroup);

    // Assemble the complete set div
    setDiv.append(mainRow, notesRow, removeSetBtn);

    return setDiv;
}

function addExerciseToTemplate(sessionHandle: DocHandle<Session>, exercise?: Exercise): void {
    sessionHandle.change((d: Session) => {
        d.exercises.push(
            exercise ? exercise : { name: "", sets: [{}] }
        )
    })
}

function addSetToExerciseTemplate(sessionHandle: DocHandle<Session>, exerciseIndex: number, set?: ExerciseSet): void {
    sessionHandle.change((d: Session) => {
        d.exercises[exerciseIndex].sets.push(
            set ? set : {}
        )
    })
}

function renderParticipantsList(session: Session): HTMLSpanElement {
    const participantsList = document.createElement('span');
    participantsList.className = 'session-info-item';

    let participantsString = Object.entries(session.participants)
        .map(([_, info]) => `${info.displayName}${isActive(info) ? '' : ` (left)`}`)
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

async function renderActiveSession(gymLog: GymLog, sessionHandle: DocHandle<Session>): Promise<void> {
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
    const session = await sessionHandle.doc()
    const sessionInfo = renderSessionInfo(session);

    // Create main content based on session type
    let mainContent: HTMLDivElement;
    if (session.template) {
        const templateHandle = await repo.find<Session>(session.template);
        const template = await templateHandle.doc();
        mainContent = await renderTemplateBasedSessionContent(sessionHandle, template, gymLog);
    } else {
        mainContent = renderFreeFormSessionContent(session, sessionHandle, gymLog);
    }

    activeSessionDiv.append(header, sessionInfo, mainContent);
}
async function renderTemplateBasedSessionContent(sessionHandle: DocHandle<Session>, template: Session, gymLog: GymLog): Promise<HTMLDivElement> {
    const session = await sessionHandle.doc();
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

        const completedExercise = session.exercises.find(ex => ex.name === exerciseTemplate.name);
        const completedSets = completedExercise?.sets || [];

        exerciseTemplate.sets.forEach((setTemplate, setIndex) => {
            const setDiv = document.createElement('div');
            const isCompleted = setIndex < completedSets.length;

            setDiv.className = 'template-set';
            setDiv.style.cssText = `margin: 10px 0; padding: 15px; border: 1px solid ${isCompleted ? '#28a745' : '#ccc'}; border-radius: 5px; background: ${isCompleted ? '#d4edda' : 'white'};`;

            if (!isCompleted) {
                const setForm = createTemplateSetForm(setTemplate, exerciseTemplate.name, session, sessionHandle, gymLog.userId);
                setDiv.appendChild(setForm);
            } else {
                // Show completed set info
                const completedInfo = createCompletedSetDisplay(completedSets[setIndex], session);
                setDiv.appendChild(completedInfo);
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

function createTemplateSetForm(setTemplate: ExerciseSet, exerciseName: string, session: Session, sessionHandle: DocHandle<Session>, userId: string): HTMLDivElement {
    const formContainer = document.createElement('div');
    formContainer.style.cssText = 'display: flex; align-items: center; gap: 15px;';

    // Checkbox
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.style.cssText = 'transform: scale(1.5); flex-shrink: 0;';

    // Create form inputs (reuse your existing input creation logic)
    const formElements: SetLogFormElements = {
        exercise: createHiddenInput(exerciseName), // Pre-filled, hidden
        weight: createNumberInput(setTemplate.weight_kg || 0),
        weightUnit: createSelectInput(['kg', 'lb'], 'kg'),
        reps: createNumberInput(setTemplate.reps || 0),
        duration: createNumberInput(setTemplate.duration_seconds ? Math.floor(setTemplate.duration_seconds / 60) : 0),
        durationUnit: createSelectInput(['seconds', 'minutes', 'hours'], 'minutes'),
        notes: createTextInput(setTemplate.notes || '', 'Optional notes...'),
        performedBy: createPerformerSelect(session, userId)
    };

    // Create inputs container
    const inputsContainer = document.createElement('div');
    inputsContainer.style.cssText = 'display: flex; gap: 15px; align-items: center; flex-wrap: wrap;';

    // Add visible inputs to container
    if (setTemplate.weight_kg) {
        const weightGroup = createInputGroup('Weight:', [formElements.weight, formElements.weightUnit]);
        inputsContainer.appendChild(weightGroup);
    }

    if (setTemplate.reps) {
        const repsGroup = createInputGroup('Reps:', [formElements.reps]);
        inputsContainer.appendChild(repsGroup);
    }

    if (setTemplate.duration_seconds) {
        const durationGroup = createInputGroup('Duration:', [formElements.duration, formElements.durationUnit]);
        inputsContainer.appendChild(durationGroup);
    }

    const notesGroup = createInputGroup('Notes:', [formElements.notes]);
    inputsContainer.appendChild(notesGroup);

    const performerGroup = createInputGroup('Performed by:', [formElements.performedBy]);
    inputsContainer.appendChild(performerGroup);

    // Checkbox handler
    checkbox.addEventListener('change', async () => {
        if (checkbox.checked) {
            await logSet(formElements, sessionHandle, userId);
            // Re-render this section or mark as completed
            formContainer.style.display = 'none'; // Simple approach
        }
    });

    formContainer.append(checkbox, inputsContainer);
    return formContainer;
}

// Helper functions to create individual inputs
function createHiddenInput(value: string): HTMLInputElement {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.value = value;
    return input;
}

function createNumberInput(value: number, className?: string): HTMLInputElement {
    const input = document.createElement('input');
    input.type = 'number';
    input.value = value.toString();
    input.step = '0.5';
    if (className) input.className = className;
    return input;
}

function createSelectInput(options: string[], selected: string, className?: string): HTMLSelectElement {
    const select = document.createElement('select');
    if (className) select.className = className;

    options.forEach(option => {
        const optionElement = document.createElement('option');
        optionElement.value = option;
        optionElement.textContent = option;
        optionElement.selected = option === selected;
        select.appendChild(optionElement);
    });
    return select;
}


function createTextInput(value: string, placeholder: string, className?: string): HTMLInputElement {
    const input = document.createElement('input');
    input.type = 'text';
    input.value = value;
    input.placeholder = placeholder;
    if (className) input.className = className;
    return input;
}

function createPerformerSelect(session: Session, userId: string, className?: string): HTMLSelectElement {
    const select = document.createElement('select');
    if (className) select.className = className;
    const options = generateParticipantOptions(session, userId);
    select.append(...options);
    return select;
}

function createInputGroup(label: string, inputs: HTMLElement[]): HTMLDivElement {
    const group = document.createElement('div');
    group.style.cssText = 'display: flex; align-items: center; gap: 5px;';

    const labelElement = document.createElement('label');
    labelElement.textContent = label;
    labelElement.style.minWidth = '80px';

    group.append(labelElement, ...inputs);
    return group;
}


// Additional helper function for set input groups (with the specific styling)
function createSetInputGroup(labelText: string, input: HTMLInputElement, select?: HTMLSelectElement): HTMLDivElement {
    const group = document.createElement('div');
    group.className = 'set-input-group';

    const label = document.createElement('label');
    label.className = 'set-input-label';
    label.textContent = labelText;

    const elements: (HTMLLabelElement | HTMLInputElement | HTMLSelectElement)[] = [label, input];
    if (select) {
        elements.push(select);
    }

    group.append(...elements);
    return group;
}

function createCompletedSetDisplay(completedSet: ExerciseSet, session: Session): HTMLDivElement {
    const container = document.createElement('div');
    container.style.cssText = 'display: flex; align-items: center; gap: 15px;';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = true;
    checkbox.disabled = true;
    checkbox.style.cssText = 'transform: scale(1.5); flex-shrink: 0;';

    const completedInfo = document.createElement('div');
    completedInfo.style.cssText = 'color: #6c757d; font-style: italic;';
    completedInfo.innerHTML = `
        Completed: ${formatCompletedSet(completedSet)}
        by ${session.participants[completedSet.performedBy!]?.displayName}
        at ${new Date(completedSet.loggedAt!).toLocaleTimeString()}
    `;

    container.append(checkbox, completedInfo);
    return container;
}

function renderFreeFormSessionContent(session: Session, sessionHandle: DocHandle<Session>, gymLog: GymLog): HTMLDivElement {
    const contentDiv = document.createElement('div');

    // Log set form
    const logSetSection = document.createElement('div');
    const form = document.createElement('div');
    form.className = 'container';

    // Create form elements using helper functions
    const formElements: SetLogFormElements = {
        exercise: createTextInput('', 'Start typing exercise name...'),
        weight: createNumberInput(0, 'set-input-field set-input-field--weight'),
        weightUnit: createSelectInput(['kg', 'lb'], 'kg', 'set-input-select'),
        reps: createNumberInput(0, 'set-input-field set-input-field--reps'),
        duration: createNumberInput(0, 'set-input-field set-input-field--duration'),
        durationUnit: createSelectInput(['seconds', 'minutes', 'hours'], 'minutes', 'set-input-select'),
        notes: createTextInput('', 'Optional notes...', 'set-input-field set-input-field--notes'),
        performedBy: createPerformerSelect(session, gymLog.userId, 'set-input-select')
    };

    // Add exercise autocomplete
    formElements.exercise.setAttribute('list', 'exercise-suggestions');
    const exerciseDatalist = document.createElement('datalist');
    exerciseDatalist.id = 'exercise-suggestions';
    knownExerciseNames.forEach(exerciseName => {
        const option = document.createElement('option');
        option.value = exerciseName;
        exerciseDatalist.appendChild(option);
    });

    // Create form layout
    const exerciseRow = createInputGroup('Exercise:', [formElements.exercise, exerciseDatalist]);
    exerciseRow.className = 'form-row';

    const setInputsRow = document.createElement('div');
    setInputsRow.className = 'set-input-row';

    const weightGroup = createSetInputGroup('Weight:', formElements.weight, formElements.weightUnit);
    const repsGroup = createSetInputGroup('Reps:', formElements.reps);
    const durationGroup = createSetInputGroup('⏱️', formElements.duration, formElements.durationUnit);

    setInputsRow.append(weightGroup, repsGroup, durationGroup);

    const notesRow = document.createElement('div');
    notesRow.className = 'set-input-row';
    const notesGroup = createSetInputGroup('📝', formElements.notes);
    notesRow.append(notesGroup);

    const performedByRow = createInputGroup('Performed by:', [formElements.performedBy]);
    const participantOptions = generateParticipantOptions(session, gymLog.userId);
    if (participantOptions.length === 1) {
        performedByRow.style.display = 'none';
    }

    const logSetButton = document.createElement('button');
    logSetButton.textContent = 'Log Set';
    logSetButton.addEventListener('click', () => { logSet(formElements, sessionHandle, gymLog.userId) });

    form.append(exerciseRow, setInputsRow, notesRow, performedByRow, logSetButton);
    logSetSection.append(form);

    const completeButton = document.createElement('button');
    completeButton.textContent = 'Done';
    completeButton.style.background = '#28a745';
    completeButton.addEventListener('click', completeSession);

    // Exercises display
    const completedExercisesContainer = document.createElement('div');
    session.exercises.forEach((exercise) => {
        completedExercisesContainer.appendChild(renderExerciseDisplay(exercise, session));
    });

    contentDiv.append(logSetSection, completeButton, completedExercisesContainer);
    return contentDiv;
}

function renderExerciseDisplay(exercise: Exercise, session: Session): HTMLDivElement {
    const exerciseDiv = document.createElement('div');
    exerciseDiv.className = 'exercise';

    const exerciseTitle = document.createElement('h3');
    exerciseTitle.className = 'container-header';
    exerciseTitle.textContent = exercise.name;
    exerciseDiv.appendChild(exerciseTitle);

    exercise.sets.forEach((set, index) => {
        const isCompleted = set.loggedAt && set.performedBy;
        if (isCompleted) {
            exerciseDiv.appendChild(renderCompletedSet(set, index, session));
        } else {
            exerciseDiv.appendChild(renderPlannedSet(set, index));
        }
    });

    return exerciseDiv;
}


function renderCompletedSet(set: ExerciseSet, index: number, session: Session): HTMLDivElement {
    const setDiv = document.createElement('div');
    setDiv.style.cssText = 'border-left: 4px solid #28a745; background: #f8fff9; padding: 10px; margin: 5px 0;';

    const setInfo = formatCompletedSet(set);
    const performedByName = session.participants[set.performedBy!]?.displayName || 'Unknown User';
    const loggedByName = set.loggedBy 
        ? session.participants[set.loggedBy]?.displayName || 'Unknown User'
        : performedByName;

    const performedInfo = performedByName !== loggedByName
        ? ` (logged by ${loggedByName})`
        : '';

    const setInfoSpan = document.createElement('span');
    setInfoSpan.style.cssText = 'font-weight: bold; color: #155724;';
    setInfoSpan.textContent = `✓ Set ${index + 1}: ${setInfo}${performedInfo}`;

    const timeInfoSpan = document.createElement('span');
    timeInfoSpan.style.cssText = 'color: #6c757d; font-size: 0.9em; margin-left: 10px;';
    const loggedTime = new Date(set.loggedAt!).toLocaleTimeString();
    timeInfoSpan.textContent = `${performedByName} @ ${loggedTime}`;

    setDiv.append(setInfoSpan, timeInfoSpan);

    if (set.notes) {
        const notesDiv = document.createElement('div');
        notesDiv.style.cssText = 'font-style: italic; color: #666; margin-top: 5px;';
        notesDiv.textContent = `Notes: ${set.notes}`;
        setDiv.appendChild(notesDiv);
    }
    return setDiv;
}

function renderPlannedSet(set: any, index: number): HTMLDivElement {
    const setDiv = document.createElement('div');
    setDiv.style.cssText = 'border-left: 4px solid #6c757d; background: #f8f9fa; padding: 10px; margin: 5px 0;';

    const setInfoSpan = document.createElement('span');
    setInfoSpan.style.cssText = 'color: #6c757d;';
    
    // Format planned set info
    const plannedInfo = formatPlannedSet(set);
    setInfoSpan.textContent = `Set ${index + 1}: ${plannedInfo}`;

    setDiv.appendChild(setInfoSpan);

    if (set.notes) {
        const notesDiv = document.createElement('div');
        notesDiv.style.cssText = 'font-style: italic; color: #6c757d; margin-top: 5px;';
        notesDiv.textContent = `Planned notes: ${set.notes}`;
        setDiv.appendChild(notesDiv);
    }
    return setDiv;
}

function formatPlannedSet(set: ExerciseSet): string {
    const parts = [];
    
    if (set.weight_kg !== undefined) {
        parts.push(`${set.weight_kg}kg`);
    }
    
    if (set.reps !== undefined) {
        parts.push(`${set.reps} reps`);
    }
    
    if (set.duration_seconds !== undefined) {
        const minutes = Math.floor(set.duration_seconds / 60);
        const seconds = set.duration_seconds % 60;
        if (minutes > 0) {
            parts.push(`${minutes}m${seconds > 0 ? ` ${seconds}s` : ''}`);
        } else {
            parts.push(`${seconds}s`);
        }
    }
    
    if (set.notes !== undefined) {
            parts.push(`(Notes: ${set.notes})`);
    }
    
    return parts.length > 0 ? parts.join(' × ') : 'No target specified';
}

function logSet(formElements: SetLogFormElements, sessionHandle: DocHandle<Session>, userId: string): void {
    const exerciseName = formElements.exercise.value.trim();
    if (!exerciseName) {
        alert("Please enter an exercise name!");
        return;
    }

    const weightValue = parseFloat(formElements.weight.value);
    const weightUnit = formElements.weightUnit.value;
    const reps = parseInt(formElements.reps.value) || undefined;
    const durationValue = parseFloat(formElements.duration.value);
    const durationUnit = formElements.durationUnit.value;
    const notes = formElements.notes.value.trim() || undefined;
    const performedBy = formElements.performedBy.value;

    // Convert to SI units
    const weight = weightValue ? convertWeightToKg(weightValue, weightUnit) : undefined;
    const duration = durationValue ? convertDurationToSeconds(durationValue, durationUnit) : undefined;

    if (!weight && !reps && !duration) {
        alert("Enter at least weight, reps, or duration!");
        return;
    }

    const setData: ExerciseSet = {
        loggedAt: new Date().toISOString(),
        loggedBy: userId,
        performedBy: performedBy || userId
    };

    if (weight) setData.weight_kg = weight;
    if (reps) setData.reps = reps;
    if (duration) setData.duration_seconds = duration;
    if (notes) setData.notes = notes;

    sessionHandle.change((d: Session) => {
        let exercise = d.exercises.find(ex => ex.name === exerciseName);
        if (!exercise) {
            // Create new exercise if it doesn't exist
            exercise = {
                name: exerciseName,
                sets: []
            };
            d.exercises.push(exercise);
        }
        exercise.sets.push(setData);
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

    if (activeSessionHandle) {
        debugInfo.currentSession = await activeSessionHandle.doc();
        debugInfo.currentSessionUrl = activeSessionHandle.url;

        if (debugInfo.currentSession.template) {
            const templateHandle = await repo.find<Session>(debugInfo.currentSession.template);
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

        activeSessionHandle = null;
        mainDocHandle = null;
        render();
    }
}

function createTemplate(): DocHandle<Session> {
    const mainDoc = mainDocHandle!.doc();
    const templateHandle = repo.create<Session>({
        name: "",
        exercises: [],
        createdBy: mainDoc.userId,
        startedAt: new Date().toISOString(),
        participants: {},
        template: null,
    });
    templateHandle.on('change', (_change: { doc: Session }) => {
        console.log('Session template changed, re-rendering');
        render();
    });

    mainDocHandle!.change((d: GymLog) => {
        d.sessionTemplates.push(templateHandle!.url)
    })
    return templateHandle;
}

function editSession(sessionHandle: DocHandle<Session>) {
    editingSessionHandle = sessionHandle;
    editingSessionHandle.on('change', (_change: { doc: Session }) => {
        console.log('Editing session changed, re-rendering');
        render();
    });
    render();
}

function removeSessionTemplate(url: AutomergeUrl) {
    mainDocHandle?.change((d: GymLog) => {
        d.sessionTemplates = d.sessionTemplates.filter(templateUrl => templateUrl !== url);
    })
}

function stopEditingSession(): void {
    editingSessionHandle = null;
    render();
}

async function renderTemplateList(gymLog: GymLog): Promise<HTMLDivElement> {
    const templateListDiv = document.createElement('div');
    templateListDiv.id = 'template-list';

    if (gymLog.sessionTemplates.length == 0) {
        templateListDiv.innerHTML = '<div style="color: #666; font-style: italic;">No templates created yet</div>';
        return templateListDiv;
    }

    const templatesWithUrls = await Promise.all(gymLog.sessionTemplates.map(async (templateUrl) => {
        try {
            const templateHandle = await repo.find<Session>(templateUrl);
            const template = await templateHandle.doc();
            return { template, templateHandle };
        } catch (error) {
            console.error('Error loading template:', error);
            return null;
        }
    }));

    templateListDiv.append(...templatesWithUrls
        .filter((item): item is { template: Session; templateHandle: DocHandle<Session> } => item !== null)
        .sort((a, b) => {
            return new Date(b.template.startedAt).getTime() - new Date(a.template.startedAt).getTime();
        })
        .map(({ template, templateHandle }) => renderSessionListElement(template, templateHandle))
    );

    return templateListDiv;
}

function renderSessionListElement(session: Session, sessionHandle: DocHandle<Session>): HTMLDivElement {
    const templateDiv = document.createElement('div');
    templateDiv.style.cssText = 'margin: 10px 0; padding: 10px; border: 1px solid #ccc; border-radius: 5px;';

    // Template name
    const nameDiv = document.createElement('div');
    nameDiv.style.fontWeight = 'bold';
    nameDiv.textContent = session.name;

    // Template details
    const detailsDiv = renderExerciseDetails(session);

    // Button container
    const buttonContainer = document.createElement('div');
    buttonContainer.style.cssText = 'margin-top: 10px; display: flex; gap: 10px; flex-wrap: wrap;';

    // Start Session button
    const startButton = document.createElement('button');
    startButton.textContent = 'Start Session';
    startButton.addEventListener('click', () => startSessionFromTemplate(sessionHandle.url));

    // Edit Plan button
    const editButton = document.createElement('button');
    editButton.textContent = 'Edit Plan';
    editButton.addEventListener('click', () => editSession(sessionHandle));

    // Copy URL button
    const copyButton = document.createElement('button');
    copyButton.textContent = 'Copy URL';
    copyButton.addEventListener('click', () => copyTemplateUrl(sessionHandle.url));

    // Remove button
    const removeButton = document.createElement('button');
    removeButton.textContent = 'Remove';
    removeButton.addEventListener('click', () => removeSessionTemplate(sessionHandle.url));

    buttonContainer.append(startButton, editButton, copyButton, removeButton);
    templateDiv.append(nameDiv, detailsDiv, buttonContainer);

    return templateDiv;
}


function renderCompletedSession(session: Session, sessionHandle: DocHandle<Session>): HTMLDivElement {
    const sessionDiv = document.createElement('div');
    sessionDiv.className = 'completed-session';
    sessionDiv.style.cssText = 'margin: 10px 0; padding: 15px; border: 1px solid #ddd; border-radius: 5px; background: #f9f9f9;';

    // Create session content

    const sessionHeader = document.createElement('div');
    sessionHeader.style.cssText = 'display: flex; justify-content: space-between; align-items: center;';

    const sessionInfo = renderSessionInfo(session);

    const buttonContainer = document.createElement('div');
    buttonContainer.style.cssText = 'display: flex; gap: 8px;';

    const editButton = document.createElement('button');
    editButton.textContent = 'Edit';
    editButton.style.cssText = 'padding: 4px 8px; background: #007bff; color: white; border: none; border-radius: 4px; cursor: pointer;';
    editButton.addEventListener('click', () => editSession(sessionHandle));

    // Copy URL button
    const copyButton = document.createElement('button');
    copyButton.textContent = 'Copy URL';
    copyButton.addEventListener('click', () => copyTemplateUrl(sessionHandle.url));

    const removeButton = document.createElement('button');
    removeButton.textContent = 'Remove';
    removeButton.style.cssText = 'padding: 4px 8px; background: #dc3545; color: white; border: none; border-radius: 4px; cursor: pointer;';
    removeButton.addEventListener('click', () => {
        mainDocHandle?.change((d) => {
            const indexToRemove = d.completedSessions.findIndex(val => val == sessionHandle.url);
            d.completedSessions.splice(indexToRemove, 1);
        })
    });

    buttonContainer.append(editButton, copyButton, removeButton);
    sessionHeader.append(sessionInfo, buttonContainer);

    sessionDiv.append(sessionHeader, renderExerciseDetails(session));
    return sessionDiv;
}

function renderExerciseDetails(session: Session): HTMLDetailsElement {
        const exerciseDetailsList = document.createElement('details');
    exerciseDetailsList.ontoggle = () => {
        if (!exerciseDetailsList.open) { return; }
        if (exerciseDetailsList.dataset.populated == 'true') { return; }

        const exerciseDivs = session.exercises.map((exercise): HTMLDivElement => {
            return renderExerciseDisplay(exercise, session);
        })
        exerciseDetailsList.dataset.populated = 'true'
        exerciseDetailsList.append(...exerciseDivs)
    };
    const exerciseSummary = document.createElement('summary');
    exerciseSummary.innerHTML = `${Object.keys(session.exercises).length} Exercises`
    exerciseDetailsList.append(exerciseSummary);
    return exerciseDetailsList
}

async function renderCompletedSessionList(gymLog: GymLog): Promise<HTMLDivElement> {
    const completedSessionList = document.createElement('div');
    completedSessionList.id = 'completed-session-list';

    type SessionData = {
        session: Session;
        handle: DocHandle<Session>;
    };

    const sessionsAndHandles = await Promise.all(
        Object.values(gymLog.completedSessions).map(async (sessionUrl): Promise<SessionData | null> => {
            try {
                const sessionHandle = await repo.find<Session>(sessionUrl);
                const session = await sessionHandle.doc();
                return { session: session, handle: sessionHandle };
            } catch (error) {
                console.warn('Failed to load session:', sessionUrl, error);
                return null;
            }
        }));

    completedSessionList.append(...sessionsAndHandles
        .filter((maybeSessionData): maybeSessionData is SessionData => maybeSessionData !== null)
        .sort((a, b) => {
            return new Date(b.session.startedAt).getTime() - new Date(a.session.startedAt).getTime(); // Most recent first
        }).map(sessionData => renderCompletedSession(sessionData.session, sessionData.handle)))
    return completedSessionList;
}

function loadTemplateFromUrlPrompt() {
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

    activeSessionHandle = repo.create<Session>({
        participants: {
            [doc.userId]: {
                displayName: doc.displayName,
                joinedAt: now,
                leftAt: null
            }
        },
        exercises: [],
        startedAt: now,
        createdBy: doc.userId,
        template: templateUrl,
        name: "",
    });

    registerSession(activeSessionHandle);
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
window.startNewSession = startFreeformSession;
window.joinSessionFromUrlPrompt = joinSessionFromUrlPrompt;
window.clearData = clearData;
window.completeSession = completeSession;
window.copySessionUrl = copySessionUrl;
window.copyMainDocumentUrl = copyMainDocumentUrl;
window.createTemplate = createTemplate;
window.removeSessionTemplate = removeSessionTemplate;
window.editSession = editSession;
window.stopEditingTemplate = stopEditingSession;
window.addExerciseToTemplate = addExerciseToTemplate;
window.loadTemplateFromUrlPrompt = loadTemplateFromUrlPrompt;
window.startSessionFromTemplate = startSessionFromTemplate;
window.copyTemplateUrl = copyTemplateUrl;

