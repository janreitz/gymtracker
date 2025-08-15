import * as Automerge from "@automerge/automerge";
import { DocHandle, AutomergeUrl, isValidAutomergeUrl, Repo } from "@automerge/automerge-repo";
import { WebSocketClientAdapter } from "@automerge/automerge-repo-network-websocket"
import { IndexedDBStorageAdapter } from "@automerge/automerge-repo-storage-indexeddb"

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
        logout: () => void;
        loadExistingDocument: () => Promise<void>;
        createNewDocument: () => Promise<void>;
        startNewSession: () => void;
        joinSessionFromUrlPrompt: () => void;
        logSet: () => void;
        showDebugInfo: () => void;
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
        logTemplatedSet: (setId: string, isChecked: boolean) => Promise<void>;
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

function logout(): void {
    mainDocHandle = null;
    render();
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

function getActiveParticipants(session: Session): string[] {
    return Object.entries(session.participants)
        .filter(([_, info]) => isActive(info))
        .map(([userId, _]) => userId);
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

async function logTemplatedSet(setId: string, isChecked: boolean): Promise<void> {
    if (!isChecked) return; // Only handle checking, not unchecking

    const [exerciseName] = setId.split('-');

    const weightInput = document.getElementById(`weight-${setId}`) as HTMLInputElement;
    const repsInput = document.getElementById(`reps-${setId}`) as HTMLInputElement;
    const durationInput = document.getElementById(`duration-${setId}`) as HTMLInputElement;
    const notesInput = document.getElementById(`notes-${setId}`) as HTMLInputElement;
    const performerSelect = document.getElementById(`performer-${setId}`) as HTMLSelectElement;

    const weight = weightInput ? parseFloat(weightInput.value) || undefined : undefined;
    const reps = repsInput ? parseInt(repsInput.value) || undefined : undefined;
    const duration = durationInput ? parseFloat(durationInput.value) * 60 || undefined : undefined; // Convert minutes to seconds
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

    // Add to session
    sessionHandle!.change((d: Session) => {
        if (!d.exercises[exerciseName]) {
            d.exercises[exerciseName] = { sets: [] };
        }
        d.exercises[exerciseName].sets.push(setData);
    });
}

async function logSet(): Promise<void> {
    const exerciseSelect = document.getElementById('set-exercise') as HTMLSelectElement;
    const exerciseName = exerciseSelect.value;
    if (!exerciseName) return;

    const weightInput = document.getElementById('set-weight') as HTMLInputElement;
    const weightUnitSelect = document.getElementById('weight-unit') as HTMLSelectElement;
    const repsInput = document.getElementById('set-reps') as HTMLInputElement;
    const durationInput = document.getElementById('set-duration') as HTMLInputElement;
    const durationUnitSelect = document.getElementById('duration-unit') as HTMLSelectElement;
    const notesInput = document.getElementById('set-notes') as HTMLInputElement;
    const performedBySelect = document.getElementById('set-performed-by') as HTMLSelectElement;

    const weightValue = parseFloat(weightInput.value);
    const weightUnit = weightUnitSelect.value;
    const reps = parseInt(repsInput.value) || undefined;
    const durationValue = parseFloat(durationInput.value);
    const durationUnit = durationUnitSelect.value;
    const notes = notesInput.value.trim() || undefined;
    const performedBy = performedBySelect.value;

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

    // Add to session
    sessionHandle!.change((d: Session) => {
        if (!d.exercises[exerciseName]) {
            d.exercises[exerciseName] = { sets: [] };
        }
        d.exercises[exerciseName].sets.push(setData);
    });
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

    showLoggedInApp();

    const gymLog: GymLog = await mainDocHandle.doc();

    document.getElementById('current-user')!.textContent = gymLog.displayName;;

    if (sessionHandle && sessionHandle.isReady()) {
        document.getElementById('active-session-div')!.style.display = 'inline-block';

        const sessionDoc: Session = await sessionHandle.doc();
        renderSession(gymLog, sessionDoc);
        return;
    }

    if (editingTemplateHandle) {
        const editingTemplate = editingTemplateHandle.doc();
        renderTemplateEditor(editingTemplate);
        return;
    }

    const mainMenuDiv = document.getElementById('main-menu-div')!;
    mainMenuDiv.style.display = 'inline-block';
    mainMenuDiv.innerHTML = "";
    mainMenuDiv.append(
        renderSessionSetup(gymLog),
        renderTemplateContainer(gymLog)
    )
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

    // Create details element for completed sessions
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
    summary.textContent = 'Completed Sessions';

    details.append(summary);
    container.append(header, newButton, joinButton, details);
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
    createButton.onclick = () => createTemplate();

    // Create Load button
    const loadButton = document.createElement('button');
    loadButton.textContent = 'Load...';
    loadButton.onclick = () => loadTemplateFromUrlPrompt();

    // Create details element for existing templates
    const details = document.createElement('details');
    details.ontoggle = async () => {
        const templateList = await renderTemplateList(gymLog);
        details.appendChild(templateList)
    }

    // Create summary
    const summary = document.createElement('summary');
    summary.textContent = 'Existing Session Plans';

    // Create template list container
    const templateList = document.createElement('div');
    templateList.id = 'template-list';

    // Assemble elements
    details.append(summary, templateList);
    container.append(header, createButton, loadButton, details);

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
    templateEditor.style.display = 'inline-block';

    templateEditor.innerHTML = ""

    // Create header
    const header = document.createElement('h3');
    header.className = 'container-header';
    header.textContent = 'Edit Plan';

    // Create close button
    const closeBtn = document.createElement('button');
    closeBtn.className = 'close-btn';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.textContent = '❌';
    closeBtn.onclick = () => stopEditingTemplate();

    // Create name input row
    const nameRow = createFormRow();
    const nameLabel = document.createElement('label');
    nameLabel.textContent = 'Name:';

    const nameInput = document.createElement('input') as HTMLInputElement;
    nameInput.type = 'text';
    nameInput.id = 'template-name-input';
    nameInput.value = template.name;
    nameInput.placeholder = 'Push Day';

    // Attach live update listener
    nameInput.addEventListener('input', () => {
        editingTemplateHandle?.change((d: SessionTemplate) => {
            d.name = nameInput.value;
        });
    });

    nameRow.append(nameLabel, nameInput);

    // Create exercises container
    const exercisesBuilder = document.createElement('div');
    exercisesBuilder.id = 'template-exercises-builder';

    template.exercises.forEach((exerciseTemplate, index) => {
        exercisesBuilder.appendChild(renderEditableExerciseTemplate(exerciseTemplate, index));
    });

    const actionsRow = createFormRow();

    const addExerciseBtn = document.createElement('button');
    addExerciseBtn.textContent = 'Add Exercise';
    addExerciseBtn.onclick = () => addExerciseToTemplate();

    const saveBtn = document.createElement('button');
    saveBtn.textContent = 'Done';
    saveBtn.onclick = () => stopEditingTemplate();

    actionsRow.append(addExerciseBtn, saveBtn);

    // Assemble the editor
    templateEditor.append(header, closeBtn, nameRow, exercisesBuilder, actionsRow);
}

function renderEditableExerciseTemplate(exercise: ExerciseTemplate, exerciseIndex: number): HTMLDivElement {

    const exerciseId = `template-exercise-${exerciseIndex}`;
    const exerciseDiv = document.createElement('div');
    exerciseDiv.className = 'template-exercise';
    exerciseDiv.style.cssText = 'margin: 15px 0; padding: 15px; border: 1px solid #ddd; border-radius: 5px; background: #f9f9f9;';

    const exerciseHeader = createFormRow()

    const nameLabel = document.createElement('label');
    nameLabel.textContent = 'Exercise Name:';

    const nameInput = document.createElement('input') as HTMLInputElement;
    nameInput.type = 'text';
    nameInput.className = 'template-exercise-name';
    nameInput.placeholder = 'Bench Press';
    nameInput.value = exercise.name || '';
    nameInput.addEventListener('input', () => {
        editingTemplateHandle?.change((d: SessionTemplate) => {
            d.exercises[exerciseIndex].name = nameInput.value;
        });
    });

    const removeButton = document.createElement('button');
    removeButton.textContent = 'Remove';
    removeButton.style.marginLeft = '10px';
    removeButton.onclick = () => exerciseDiv.remove();

    exerciseHeader.append(nameLabel, nameInput, removeButton);

    // Create the sets container section
    const setsContainerDiv = document.createElement('div');
    setsContainerDiv.className = 'template-sets-container';

    const setsLabel = document.createElement('strong');
    setsLabel.textContent = 'Sets:';

    const setsListDiv = document.createElement('div');
    setsListDiv.className = 'template-sets-list';
    setsListDiv.id = `${exerciseId}-sets`;

    const addSetButton = document.createElement('button');
    addSetButton.textContent = 'Add Set';
    addSetButton.style.marginTop = '5px';
    addSetButton.onclick = () => addSetToExerciseTemplate(exerciseIndex);

    exercise.sets.forEach((setTemplate, setIndex) => {
        setsContainerDiv.append(renderEditableSetTemplate(setTemplate, exerciseIndex, setIndex));
    });

    exerciseDiv.append(exerciseHeader, setsContainerDiv, addSetButton,);
    return exerciseDiv
}

function renderEditableSetTemplate(setTemplate: SetTemplate, exerciseIndex: number, setIndex: number): HTMLDivElement {
    const setDiv = document.createElement('div') as HTMLDivElement;
    setDiv.style.cssText = 'margin: 5px 0; padding: 10px; border: 1px solid #ccc; border-radius: 3px; background: white;';
    // Create main input row
    const mainRow = document.createElement('div');
    mainRow.style.cssText = 'display: flex; gap: 10px; align-items: center;';

    // Weight input section
    const weightLabel = document.createElement('label');
    weightLabel.textContent = 'Weight:';

    const weightInput = document.createElement('input') as HTMLInputElement;
    weightInput.type = 'number';
    weightInput.className = 'template-set-weight';
    weightInput.step = '0.5';
    weightInput.style.width = '80px';
    weightInput.value = setTemplate.weight?.toString() || '';
    weightInput.placeholder = '80';

    // Live update for weight
    weightInput.addEventListener('input', () => {
        editingTemplateHandle?.change((d: SessionTemplate) => {
            d.exercises[exerciseIndex].sets[setIndex].weight = parseFloat(weightInput.value) || undefined;
        });
    });

    const weightUnit = document.createElement('span');
    weightUnit.textContent = 'kg';

    // Reps input section
    const repsLabel = document.createElement('label');
    repsLabel.textContent = 'Reps:';

    const repsInput = document.createElement('input') as HTMLInputElement;
    repsInput.type = 'number';
    repsInput.className = 'template-set-reps';
    repsInput.style.width = '60px';
    repsInput.value = setTemplate.reps?.toString() || '';
    repsInput.placeholder = '8';

    // Live update for reps
    repsInput.addEventListener('input', () => {
        editingTemplateHandle?.change((d: SessionTemplate) => {
            d.exercises[exerciseIndex].sets[setIndex].reps = parseInt(repsInput.value) || undefined;
        });
    });

    // Duration input section
    const durationLabel = document.createElement('label');
    durationLabel.textContent = 'Duration:';

    const durationInput = document.createElement('input') as HTMLInputElement;
    durationInput.type = 'number';
    durationInput.className = 'template-set-duration';
    durationInput.style.width = '80px';
    durationInput.value = setTemplate.duration_seconds?.toString() || '';
    durationInput.placeholder = '30';

    // Live update for duration
    durationInput.addEventListener('input', () => {
        editingTemplateHandle?.change((d: SessionTemplate) => {
            d.exercises[exerciseIndex].sets[setIndex].duration_seconds = parseInt(durationInput.value) || undefined;
        });
    });

    const durationUnit = document.createElement('span');
    durationUnit.textContent = 'seconds';

    // Remove set button
    const removeSetBtn = document.createElement('button');
    removeSetBtn.textContent = 'Remove Set';
    removeSetBtn.style.marginLeft = '10px';
    removeSetBtn.onclick = () => removeSetTemplate(exerciseIndex, setIndex);

    // Assemble main row
    mainRow.append(
        weightLabel, weightInput, weightUnit,
        repsLabel, repsInput,
        durationLabel, durationInput, durationUnit,
        removeSetBtn
    );

    // Create notes row
    const notesRow = document.createElement('div');
    notesRow.style.marginTop = '5px';

    const notesLabel = document.createElement('label');
    notesLabel.textContent = 'Notes:';

    const notesInput = document.createElement('input') as HTMLInputElement;
    notesInput.type = 'text';
    notesInput.className = 'template-set-notes';
    notesInput.style.width = '300px';
    notesInput.value = setTemplate.notes || '';
    notesInput.placeholder = 'Optional notes...';

    // Live update for notes
    notesInput.addEventListener('input', () => {
        editingTemplateHandle?.change((d: SessionTemplate) => {
            d.exercises[exerciseIndex].sets[setIndex].notes = notesInput.value.trim() || undefined;
        });
    });

    notesRow.append(notesLabel, notesInput);

    // Assemble the complete set div
    setDiv.append(mainRow, notesRow);

    return setDiv;
}

// Supporting action functions that would be called by the buttons
function removeSetTemplate(exerciseIndex: number, setIndex: number): void {
    editingTemplateHandle?.change((d: SessionTemplate) => {
        d.exercises[exerciseIndex].sets.splice(setIndex, 1);
    });

    render();
}

function addExerciseToTemplate(exercise?: ExerciseTemplate): void {
    editingTemplateHandle?.change((d: SessionTemplate) => {
        d.exercises.push(
            exercise ? exercise : { name: "", sets: [{}] }
        )
    })
    render();
}

function addSetToExerciseTemplate(exerciseIndex: number, set?: SetTemplate): void {
    editingTemplateHandle?.change((d: SessionTemplate) => {
        d.exercises[exerciseIndex].sets.push(
            set ? set : {}
        )
    })
    render();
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


async function renderSession(gymLog: GymLog, session: Session): Promise<void> {
    updateSessionInfo(session);

    if (session.template) {
        const templateHandle = await repo.find<SessionTemplate>(session.template!);
        const template = await templateHandle.doc();
        renderTemplateBasedSession(gymLog, session, template);
    } else {
        renderFreeFormSession(gymLog, session);
    }
}

function renderTemplateBasedSession(mainDoc: GymLog, session: Session, templateDoc: SessionTemplate) {

    document.getElementById('template-session-div')!.style.display = 'inline-block';;
    document.getElementById('freeform-session-div')!.style.display = 'none';
    document.getElementById('current-template-name')!.textContent = templateDoc.name;

    // Render template exercises in checkbox style
    const container = document.getElementById('template-exercises-container')!;
    container.innerHTML = '';

    Object.entries(templateDoc.exercises).forEach(([exerciseName, exerciseTemplate]) => {
        const exerciseDiv = document.createElement('div');
        exerciseDiv.className = 'template-exercise-container';
        exerciseDiv.style.cssText = 'margin: 20px 0; padding: 15px; border: 2px solid #ddd; border-radius: 8px; background: #f9f9f9;';

        let html = `<h3>${exerciseName}</h3>`;

        // Get completed sets for this exercise
        const completedSets = session.exercises[exerciseName]?.sets || [];

        exerciseTemplate.sets.forEach((setTemplate, setIndex) => {
            const setId = `${exerciseName}-set-${setIndex}`;
            const isCompleted = setIndex < completedSets.length;

            html += `
                <div class="template-set" style="margin: 10px 0; padding: 15px; border: 1px solid ${isCompleted ? '#28a745' : '#ccc'}; border-radius: 5px; background: ${isCompleted ? '#d4edda' : 'white'};">
                    <div style="display: flex; align-items: center; gap: 15px; margin-bottom: 10px;">
                        <input type="checkbox" id="checkbox-${setId}" ${isCompleted ? 'checked disabled' : ''} 
                               onchange="logTemplatedSet('${setId}', this.checked)" 
                               style="transform: scale(1.5);" />
                        <label for="checkbox-${setId}" style="font-weight: bold; ${isCompleted ? 'text-decoration: line-through; color: #6c757d;' : ''}">
                            Set ${setIndex + 1}: ${formatTemplateSetInfo(setTemplate)}
                        </label>
                    </div>
                    
                    ${!isCompleted ? `
                        <div id="inputs-${setId}" style="display: flex; gap: 15px; align-items: center; flex-wrap: wrap; margin-left: 30px;">
                            ${setTemplate.weight ? `
                                <div>
                                    <label>Weight:</label>
                                    <input type="number" id="weight-${setId}" value="${setTemplate.weight}" step="0.5" style="width: 80px; margin-left: 5px;" />
                                    <span>kg</span>
                                </div>
                            ` : ''}
                            
                            ${setTemplate.reps ? `
                                <div>
                                    <label>Reps:</label>
                                    <input type="number" id="reps-${setId}" value="${setTemplate.reps}" style="width: 60px; margin-left: 5px;" />
                                </div>
                            ` : ''}
                            
                            ${setTemplate.duration_seconds ? `
                                <div>
                                    <label>Duration:</label>
                                    <input type="number" id="duration-${setId}" value="${Math.floor(setTemplate.duration_seconds / 60)}" style="width: 80px; margin-left: 5px;" />
                                    <span>minutes</span>
                                </div>
                            ` : ''}
                            
                            <div>
                                <label>Notes:</label>
                                <input type="text" id="notes-${setId}" value="${setTemplate.notes || ''}" placeholder="Optional notes..." style="width: 200px; margin-left: 5px;" />
                            </div>
                            
                            <div>
                                <label>Performed by:</label>
                                <select id="performer-${setId}" style="margin-left: 5px;">
                                    ${generateParticipantOptions(session, mainDoc.userId)}
                                </select>
                            </div>
                        </div>
                    ` : `
                        <div style="margin-left: 30px; color: #6c757d; font-style: italic;">
                            Completed: ${formatCompletedSet(completedSets[setIndex])}
                            by ${session.participants[completedSets[setIndex].performedBy]?.displayName}
                            at ${new Date(completedSets[setIndex].loggedAt).toLocaleTimeString()}
                        </div>
                    `}
                </div>
            `;
        });

        exerciseDiv.innerHTML = html;
        container.appendChild(exerciseDiv);
    });
}


async function renderFreeFormSession(gymLog: GymLog, sessionDoc: Session): Promise<void> {

    document.getElementById('template-session-div')!.style.display = 'none';
    document.getElementById('freeform-session-div')!.style.display = 'inline-block';

    // Update exercise suggestions from completed sessions
    const exerciseInput = document.getElementById('set-exercise') as HTMLInputElement | null;
    const exerciseDatalist = document.getElementById('exercise-suggestions') as HTMLDataListElement | null;

    if (exerciseInput && exerciseDatalist) {
        exerciseDatalist.innerHTML = '';
        getKnownExercises(gymLog, sessionDoc).then(knownExercises => {
            knownExercises.forEach(exerciseName => {
                const option = document.createElement('option');
                option.value = exerciseName;
                exerciseDatalist.appendChild(option);
            });
        })
    }

    // Update "Performed By" dropdown with session participants
    const performedBySelect = document.getElementById('set-performed-by') as HTMLSelectElement;
    if (performedBySelect) {
        populateParticipantsDropdown(performedBySelect, sessionDoc, gymLog.userId);
    }

    // Render exercises and sets
    const container = document.getElementById('exercises-container')!;
    container.innerHTML = '';

    Object.entries(sessionDoc.exercises).forEach(([exerciseName, exerciseData]) => {
        container.appendChild(renderExercise(exerciseName, exerciseData, sessionDoc));
    });
}

function renderExercise(exerciseName: string, exerciseData: Exercise, session: Session): HTMLDivElement {
    const exerciseDiv = document.createElement('div');
    exerciseDiv.className = 'exercise';
    let html = `<h3 class="container-header">${exerciseName}</h3>`;
    exerciseData.sets.forEach((set, index) => {
        const setInfo = formatCompletedSet(set);

        // Show performedBy if different from loggedBy
        const performedByName: string = session.participants[set.performedBy].displayName;
        const loggedByName: string = session.participants[set.loggedBy].displayName;
        const performedInfo = performedByName && performedByName !== loggedByName
            ? ` (logged by ${loggedByName}) `
            : '';

        html += `
                                <div class="set">
                                    <span>Set ${index + 1}: ${setInfo}${performedInfo}</span>
                                    <span>${performedByName} @ ${new Date(set.loggedAt).toLocaleTimeString()}</span>
                                </div>
                            `;

        if (set.notes) {
            html += `<div style="font-style: italic; color: #666; margin-left: 10px;">Notes: ${set.notes}</div>`;
        }
    });

    exerciseDiv.innerHTML = html;
    return exerciseDiv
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

function showLoggedInApp(): void {
    const loadingScreen = document.getElementById('loading-screen');
    const userSetup = document.getElementById('user-setup');
    const appContent = document.getElementById('app-content');

    if (loadingScreen) loadingScreen.style.display = 'none';
    if (userSetup) userSetup.style.display = 'none';
    if (appContent) appContent.style.display = 'block';

    console.log('Showing logged-in app');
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
                        ${Object.keys(template.exercises).length} exercises
                        • Created ${new Date(template.createdAt).toLocaleDateString()}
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
    date.textContent = `${new Date(session.startedAt).toISOString()} (${Object.values(session.participants).map(p => p.displayName).join(', ')})`;

    const exerciseDetailsList = document.createElement('details');
    exerciseDetailsList.ontoggle = () => {
        if (!exerciseDetailsList.open) {
            return;
        }
        const exerciseDivs = Object.entries(session.exercises).map(([name, exercise]): HTMLDivElement => {
            return renderExercise(name, exercise, session);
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
function updateSessionInfo(sessionDoc: Session): void {
    const sessionDateElement = document.getElementById('session-date');
    const participantsElement = document.getElementById('participants');

    if (sessionDateElement) {
        sessionDateElement.textContent = new Date(sessionDoc.startedAt).toLocaleString();
    }
    if (participantsElement) {
        participantsElement.textContent = Object.values(sessionDoc.participants)
            .map(info => info.leftAt === null ? info.displayName : `${info.displayName} (left)`)
            .join(', ');
    }
}

function populateParticipantsDropdown(selectElement: HTMLSelectElement, sessionDoc: Session, currentUserId: string): void {
    selectElement.innerHTML = '<option value="">Select participant...</option>';

    Object.entries(sessionDoc.participants).filter(([_, info]) => info.leftAt === null)
        .forEach(([userId, info]) => {
            const option = document.createElement('option');
            option.value = userId;
            option.textContent = info.displayName;
            if (userId === currentUserId) {
                option.selected = true;
            }
            selectElement.appendChild(option);
        });
}

function generateParticipantOptions(sessionDoc: Session, currentUserId: string): string {
    return Object.entries(sessionDoc.participants)
        .filter(([_, info]) => info.leftAt === null)
        .map(([userId, info]) => `<option value="${userId}" ${userId === currentUserId ? 'selected' : ''}>${info.displayName}</option>`)
        .join('');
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
window.logout = logout;
window.joinSessionFromUrlPrompt = joinSessionFromUrlPrompt;
window.logSet = logSet;
window.showDebugInfo = showDebugInfo;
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
window.logTemplatedSet = logTemplatedSet;
window.addSetToExerciseTemplate = addSetToExerciseTemplate;
window.copyTemplateUrl = copyTemplateUrl;

