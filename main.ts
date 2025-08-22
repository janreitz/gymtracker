import * as Automerge from "@automerge/automerge";
import { DocHandle, AutomergeUrl, isValidAutomergeUrl, Repo } from "@automerge/automerge-repo";
import { WebSocketClientAdapter } from "@automerge/automerge-repo-network-websocket"
import { IndexedDBStorageAdapter } from "@automerge/automerge-repo-storage-indexeddb"

import Sortable from 'sortablejs';

const CURRENT_SCHEMA_VERSION = 3;

interface ExerciseSet {
    loggedAt?: string;
    loggedBy?: string;
    performedBy?: string;
    weight_kg?: number;
    reps?: number;
    duration_seconds?: number;
    notes?: string;
}

interface ExerciseDocument {
    name: string;
    notes: string;
    tags: string[];
    createdAt: string;
    createdBy: string;
    lastEditedAt: string;
    lastEditedBy: string;
}

function isExerciseDoc(doc: any): doc is ExerciseDocument {
    return 'notes' in doc;
}

interface Exercise {
    sets: ExerciseSet[];
    docUrl: AutomergeUrl;
    notes: string;
}

interface ParticipantInfo {
    displayName: string;
    joinedAt: string;
    leftAt: string | null;  // null = still active
}

interface SessionTemplate {
    name: string;
    exercises: Exercise[];
    createdAt: string;
    createdBy: string;
    lastEditedAt: string;
    lastEditedBy: string;
}

function isSessionTemplate(obj: any): obj is SessionTemplate {
    return !('participants' in obj);
}

interface Session {
    participants: Record<string, ParticipantInfo>; // userId -> info
    exercises: Exercise[];
    startedAt: string;
    createdBy: string; // userid
    completedAt?: string;
    lastEditedAt?: string;
    lastEditedBy?: string;
    template: AutomergeUrl | null;
}

function isSession(item: any): item is Session {
    return 'participants' in item;
}

interface GymLog {
    schemaVersion: number;
    userId: string;
    displayName: string;
    currentSessionUrl: AutomergeUrl | null;
    completedSessions: AutomergeUrl[];
    createdAt: string;
    sessionTemplates: AutomergeUrl[];
    exerciseLibrary: AutomergeUrl[]; // User's exercise collection
}

interface SetLogFormElements {
    weight: HTMLInputElement;
    weightUnit: HTMLSelectElement;
    reps: HTMLInputElement;
    duration: HTMLInputElement;
    durationUnit: HTMLSelectElement;
    notes: HTMLInputElement;
    performedBy?: HTMLSelectElement;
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
let editingDocHandle: DocHandle<Session | SessionTemplate | ExerciseDocument> | null = null;
interface ExerciseInfoCache {
    name: string;
    referencedBy: AutomergeUrl[];
}
let exerciseInfoCachesByDocUrl: Record<AutomergeUrl, ExerciseInfoCache>;

// Use Immediately Invoked Function Expression to simulate function local static variables,
// to avoid exposing currentRenderPromise and renderQueued globally
const scheduleRender = (() => {
    // The returned function holding references to these variables keeps them alive
    let currentRenderPromise: Promise<void> | null = null;
    let renderQueued = false;
    
    return function(schedulingCode: string = '') {
        if (!currentRenderPromise) {
            currentRenderPromise = render().finally(() => {
                currentRenderPromise = null;
                
                if (renderQueued) {
                    renderQueued = false;
                    scheduleRender('queued render');
                }
            });
        } else if (!renderQueued) {
            renderQueued = true;
            console.log(`Render queued (${schedulingCode})`);
        } else {
            console.log(`Render already queued (${schedulingCode})`);
        }
    };
})();

const MAIN_DOC_URL_KEY = 'gymtracker-main-doc-url';
let maybeExistingMainDocUrl = localStorage.getItem(MAIN_DOC_URL_KEY);
if (maybeExistingMainDocUrl && isValidAutomergeUrl(maybeExistingMainDocUrl)) {
    loadMainDocument(maybeExistingMainDocUrl)
} else {
    scheduleRender();
}

async function loadMainDocument(docId: AutomergeUrl): Promise<void> {
    console.log('Attempting to load main document with ID:', docId);
    mainDocHandle = await repo.find<GymLog>(docId);

    try {
        await performMigrations(mainDocHandle, repo);
    } catch (error) {
        console.error('Migration failed:', error);
        alert('Failed to update document format. Please contact support.');
        return;
    }

    registerMainDocument(mainDocHandle)
    mainDocHandle.whenReady().then(
        async () => {
            console.log('Successfully loaded existing main document:', docId);
            const doc = await mainDocHandle?.doc()
            if (doc?.currentSessionUrl) {
                const sessionHandle = await repo.find<Session>(doc.currentSessionUrl)
                registerSession(sessionHandle);
            }
            scheduleRender();
        },
    );
    scheduleRender();
}

async function createMainDocument(username: string): Promise<void> {
    mainDocHandle = repo.create<GymLog>({
        schemaVersion: CURRENT_SCHEMA_VERSION,
        completedSessions: [],
        sessionTemplates: [],
        exerciseLibrary: [],
        userId: crypto.randomUUID(),
        displayName: username,
        createdAt: new Date().toISOString(),
        currentSessionUrl: null
    });
    console.log('Created new main document:', mainDocHandle.url);
    registerMainDocument(mainDocHandle)
    scheduleRender();
}

function registerMainDocument(docHandle: DocHandle<GymLog>): void {
    docHandle.on('change', (_change: { doc: GymLog }) => {
        console.log('Main document changed, re-rendering');
        scheduleRender();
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
    const newSessionHandle = repo.create<Session>({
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
    registerSession(newSessionHandle);
}

async function startSessionFromTemplate(templateUrl: AutomergeUrl): Promise<void> {
    const doc = await mainDocHandle!.doc();
    const now = new Date().toISOString();

    const newSessionHandle = repo.create<Session>({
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
    });

    registerSession(newSessionHandle);
}

async function joinSessionFromUrlPrompt() {
    const url = promptUrlInput('Enter session URL to join:', 'automerge:...');
    if (!url) {
        return;
    }


    const retrievedDocumentHandle = await repo.find<Session>(url);
    const retrievedDocument = await retrievedDocumentHandle.doc();

    if (isSession(retrievedDocument)) {
        const doc: GymLog = await mainDocHandle!.doc();
        retrievedDocumentHandle.change((d: Session) => {
            d.participants[doc.userId] = {
                displayName: doc.displayName,
                joinedAt: new Date().toISOString(),
                leftAt: null
            };
        })
        registerSession(retrievedDocumentHandle)
    } else {
        alert('Provided URL did not point to a Session');
        return;
    }
}

function registerSession(sessionHandle: DocHandle<Session>): void {
    sessionHandle.on('change', (_change: { doc: Session }) => {
        console.log('Session document changed, re-rendering');
        scheduleRender();
    });

    mainDocHandle!.change((d: GymLog) => {
        d.currentSessionUrl = sessionHandle.url
    });

    activeSessionHandle = sessionHandle;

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

async function getExerciseInfoCache(mainDoc: GymLog): Promise<Record<AutomergeUrl, ExerciseInfoCache>> {
    const exerciseNamesByUrl: Record<AutomergeUrl, ExerciseInfoCache> = {};

    await mainDoc.exerciseLibrary.forEach(async (exerciseUrl) => {
        try {
            const handle = await repo.find<ExerciseDocument>(exerciseUrl);
            const exerciseDoc = await handle.doc();
            exerciseNamesByUrl[exerciseUrl] = { name: exerciseDoc.name, referencedBy: [] };
        } catch (error) {
            console.warn('Failed to load ExerciseDocument:', exerciseUrl, error);
            exerciseNamesByUrl[exerciseUrl] = { name: '', referencedBy: [] };
        }
    });

    const allSessionUrls = [
        ...(mainDoc.completedSessions),
        ...(mainDoc.sessionTemplates),
    ];

    await Promise.all(allSessionUrls.map(async (sessionUrl) => {
        try {
            const sessionHandle = await repo.find<Session | SessionTemplate>(sessionUrl);
            const doc = await sessionHandle.doc();
            doc.exercises.map(exercise => exercise.docUrl)
                .forEach((url) => {
                    exerciseNamesByUrl[url].referencedBy.push(sessionHandle.url);
                })
        } catch (error) {
            console.warn('Failed to load session:', sessionUrl, error);
        }
    }));
    return exerciseNamesByUrl;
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

    // Update derived state
    exerciseInfoCachesByDocUrl = await getExerciseInfoCache(gymLog);

    document.getElementById('current-user')!.textContent = gymLog.displayName;

    if (editingDocHandle) {
        const editingSession = await editingDocHandle.doc();
        renderEditor(editingSession, editingDocHandle, mainDocHandle, gymLog.userId);
    } else if (activeSessionHandle) {
        await renderActiveSession(gymLog, mainDocHandle, activeSessionHandle);
    } else {
        const mainMenuDiv = document.getElementById('main-menu-div')!;
        mainMenuDiv.style.display = 'block';
        mainMenuDiv.innerHTML = "";
        mainMenuDiv.append(
            renderSessionSetup(gymLog),
            renderTemplateContainer(gymLog),
            renderExerciseLibrary(gymLog, mainDocHandle),
        )
    }

    showDebugInfo()
}

function renderSessionSetup(gymLog: GymLog): HTMLDivElement {
    // Create main container
    const container = document.createElement('div');
    container.className = 'container';

    const header = document.createElement('h3');
    header.className = 'container-header';
    header.textContent = 'Sessions';

    const topButtonRow = document.createElement('div');
    topButtonRow.className = 'top-button-row'

    const newButton = document.createElement('button');
    newButton.textContent = 'Start';
    newButton.onclick = () => startFreeformSession();

    const joinButton = document.createElement('button');
    joinButton.textContent = 'Join...';
    joinButton.onclick = () => joinSessionFromUrlPrompt();

    topButtonRow.append(newButton, joinButton)
    container.append(header, topButtonRow)

    // Create details element for completed sessions
    if (gymLog.completedSessions.length > 0) {
        const details = document.createElement('details');
        details.className = 'content-details'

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

    const header = document.createElement('h3');
    header.className = 'container-header';
    header.textContent = 'Plans';

    const topButtonRow = document.createElement('div');
    topButtonRow.className = 'top-button-row'

    const createButton = document.createElement('button');
    createButton.textContent = 'Create';
    createButton.onclick = () => {
        const templateHandle = createTemplate();
        edit(templateHandle)
    }

    const loadButton = document.createElement('button');
    loadButton.textContent = 'Load...';
    loadButton.onclick = () => loadTemplateFromUrlPrompt();


    topButtonRow.append(createButton, loadButton)
    container.append(header, topButtonRow)

    // Create details element for existing templates
    if (gymLog.sessionTemplates.length > 0) {
        const details = document.createElement('details');
        details.className = 'content-details'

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


function renderExerciseLibrary(gymLog: GymLog, handle: DocHandle<GymLog>): HTMLDivElement {
    // Create main container
    const container = document.createElement('div');
    container.className = 'container';

    const header = document.createElement('h3');
    header.className = 'container-header';
    header.textContent = 'Exercise Library';

    const topButtonRow = document.createElement('div');
    topButtonRow.className = 'top-button-row'

    const exerciseNameInput = createExerciseNameInput();

    const addExerciseBtn = document.createElement('button');
    addExerciseBtn.textContent = 'Add Exercise';
    addExerciseBtn.onclick = () => {
        getOrCreateExerciseDocUrl(handle, exerciseNameInput.value, gymLog.userId);
    }

    const loadButton = document.createElement('button');
    loadButton.textContent = 'Load...';
    loadButton.onclick = () => loadExerciseFromUrlPrompt();


    topButtonRow.append(exerciseNameInput, addExerciseBtn, loadButton)
    container.append(header, topButtonRow)

    // Create details element for existing exercises
    if (gymLog.exerciseLibrary.length > 0) {
        const details = document.createElement('details');
        details.className = 'content-details'

        details.ontoggle = async () => {
            if (!details.open) { return; }
            // Protect against multiple append
            if (details.dataset.loaded === 'true') return;

            const exerciseList = await renderExerciseList(gymLog);
            details.appendChild(exerciseList)

            details.dataset.loaded = 'true'; // Mark as loaded
        }

        // Create summary
        const summary = document.createElement('summary');
        summary.textContent = `${gymLog.exerciseLibrary.length} exercises`;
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

function renderEditor<T extends Session | SessionTemplate | ExerciseDocument>(doc: T, handle: DocHandle<T>, gymLogHandle: DocHandle<GymLog>, userId: string) {

    let templateEditor = document.getElementById('template-editor') as HTMLDivElement;
    templateEditor.style.display = 'block';
    templateEditor.innerHTML = ""

    if (isExerciseDoc(doc)) {
        templateEditor.appendChild(renderExerciseDocumentEditor(doc, handle as DocHandle<ExerciseDocument>, gymLogHandle, userId));
    } else {
        templateEditor.appendChild(renderSessionEditor(doc, handle as DocHandle<Exclude<T, ExerciseDocument>>, gymLogHandle, userId));
    }
}

function renderSessionEditor(sessionDoc: Session | SessionTemplate, sessionHandle: DocHandle<Session | SessionTemplate>, gymLogHandle: DocHandle<GymLog>, userId: string) {
    // Create header
    const headerRow = createFormRow();
    const header = document.createElement('label');
    header.className = 'container-header';
    header.textContent = 'Edit Plan';

    headerRow.append(header)

    if (isSessionTemplate(sessionDoc)) {
        const nameInput = document.createElement('input') as HTMLInputElement;
        nameInput.type = 'text';
        nameInput.id = 'template-name-input';
        nameInput.value = sessionDoc.name;
        nameInput.placeholder = 'Push Day';
        nameInput.addEventListener('blur', () => {
            sessionHandle.change((d: any) => {
                if (isSessionTemplate(d)) {
                    d.name = nameInput.value;
                }
            });
        });
        headerRow.append(nameInput);
    }

    // Create exercises container
    const exercisesBuilder = document.createElement('div');
    exercisesBuilder.id = 'template-exercises-builder';

    sessionDoc.exercises.forEach(async (exerciseTemplate, index) => {
        exercisesBuilder.appendChild(await renderExerciseEditor(sessionDoc, sessionHandle, gymLogHandle, userId, exerciseTemplate, index));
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

            sessionHandle.change((d: Session | SessionTemplate) => {
                // Deep copy the exercise
                const exerciseToMove = JSON.parse(JSON.stringify(d.exercises[oldIndex]))
                // Remove and insert
                d.exercises.splice(oldIndex, 1);
                d.exercises.splice(newIndex, 0, exerciseToMove);
            });

        }
    });

    const addExerciseRow = createFormRow();

    const exerciseNameInput = createExerciseNameInput();

    const addExerciseBtn = document.createElement('button');
    addExerciseBtn.textContent = 'Add Exercise';
    addExerciseBtn.onclick = () => {
        const exerciseUrl = getOrCreateExerciseDocUrl(gymLogHandle, exerciseNameInput.value, userId);
        if (exerciseUrl) {
            addExercise(sessionHandle, {
                docUrl: exerciseUrl,
                sets: [{}],
                notes: "",
            });
        }
    };


    const saveBtn = document.createElement('button');
    saveBtn.textContent = 'Done';
    saveBtn.className = "ok-btn";
    saveBtn.onclick = () => stopEditing();

    addExerciseRow.append(exerciseNameInput, addExerciseBtn);

    // Assemble the editor
    const editorDiv = document.createElement('div');
    editorDiv.append(headerRow, exercisesBuilder, addExerciseRow, saveBtn);
    return editorDiv;
}


function createNotesSection(doc: ExerciseDocument, handle: DocHandle<ExerciseDocument>, userId: string): HTMLDivElement {
    const notesSection = document.createElement('div');
    notesSection.className = 'form-section';

    const notesLabel = document.createElement('label');
    notesLabel.textContent = 'Notes';
    notesLabel.className = 'field-label';
    notesLabel.htmlFor = 'exercise-notes-input';

    const notesTextarea = document.createElement('textarea') as HTMLTextAreaElement;
    notesTextarea.id = 'exercise-notes-input';
    notesTextarea.className = 'notes-textarea';
    notesTextarea.value = doc.notes || '';
    notesTextarea.placeholder = 'Add exercise notes, instructions, or tips...';
    notesTextarea.rows = 4;

    // Auto-resize functionality
    notesTextarea.addEventListener('input', () => {
        notesTextarea.style.height = 'auto';
        notesTextarea.style.height = notesTextarea.scrollHeight + 'px';
    });

    notesTextarea.addEventListener('blur', () => {
        handle.change((d: ExerciseDocument) => {
            d.notes = notesTextarea.value;
            d.lastEditedAt = new Date().toISOString();
            d.lastEditedBy = userId;
        });
    });

    notesSection.append(notesLabel, notesTextarea);
    return notesSection;
}

function renderExerciseDocumentEditor(doc: ExerciseDocument, handle: DocHandle<ExerciseDocument>, gymLogHandle: DocHandle<GymLog>, userId: string): HTMLDivElement {
    const editorDiv = document.createElement('div');
    // Create header
    const headerRow = createFormRow();
    const header = document.createElement('label');
    header.className = 'container-header';
    header.textContent = 'Edit Exercise';
    headerRow.append(header);

    const nameInput = createExerciseNameInput(doc.name)
    nameInput.addEventListener('blur', () => {
        handle.change((d: ExerciseDocument) => {
            d.name = nameInput.value;
            d.lastEditedAt = new Date().toISOString();
            d.lastEditedBy = userId;
        });
    });

    headerRow.append(nameInput);


    // Done button
    const doneRow = createFormRow();
    const doneBtn = document.createElement('button');
    doneBtn.textContent = 'Done';
    doneBtn.className = 'ok-btn';
    doneBtn.onclick = () => stopEditing(); // Assuming this function exists

    doneRow.append(doneBtn);

    // Assemble the editor
    editorDiv.append(
        headerRow,
        renderExerciseMetaData(doc),
        createNotesSection(doc, handle, userId),
        renderTagsEditor(doc, handle, userId),
        doneRow
    );
    return editorDiv;
}

function createExerciseNameInput(value: string = ''): HTMLInputElement {
    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'exercise-name-input';
    nameInput.placeholder = 'Start typing exercise name...';
    nameInput.value = value;
    nameInput.setAttribute('list', 'exercise-suggestions');

    const exerciseDatalist = document.createElement('datalist');
    exerciseDatalist.id = 'exercise-suggestions';
    Object.values(exerciseInfoCachesByDocUrl).forEach(exerciseCache => {
        const option = document.createElement('option');
        option.value = exerciseCache.name;
        exerciseDatalist.appendChild(option);
    });

    nameInput.appendChild(exerciseDatalist);
    return nameInput;
}

function getExerciseName(url: AutomergeUrl): string {
    return exerciseInfoCachesByDocUrl[url].name;
}

function getOrCreateExerciseDocUrl(gymLogHandle: DocHandle<GymLog>, exerciseName: string, userId: string): AutomergeUrl | null {
    if (!exerciseName.trim()) {
        alert("Please enter an exercise name!");
        return null;
    }

    const maybeUrl = (Object.keys(exerciseInfoCachesByDocUrl) as AutomergeUrl[]).find((url) => exerciseInfoCachesByDocUrl[url].name == exerciseName);

    if (maybeUrl) {
        return maybeUrl;
    }

    const now = new Date().toISOString();

    const newExerciseDocHandle = repo.create<ExerciseDocument>({
        name: exerciseName,
        createdAt: now,
        lastEditedAt: now,
        createdBy: userId,
        lastEditedBy: userId,
        notes: "",
        tags: [],
    });

    gymLogHandle.change((d: GymLog) => {
        d.exerciseLibrary.push(newExerciseDocHandle.url)
    })

    return newExerciseDocHandle.url;
}

async function renderExerciseEditor(doc: Session | SessionTemplate, sessionHandle: DocHandle<Session | SessionTemplate>, gymLogHandle: DocHandle<GymLog>, userId: string, exercise: Exercise, exerciseIndex: number): Promise<HTMLDivElement> {

    const exerciseId = `template-exercise-${exerciseIndex}`;
    const exerciseDiv = document.createElement('div');
    exerciseDiv.className = 'template-exercise';

    const exerciseHeader = createFormRow()

    const nameLabel = document.createElement('label');
    nameLabel.textContent = 'Exercise Name:';

    const exerciseDocHandle = await repo.find<ExerciseDocument>(exercise.docUrl)
    const exerciseDoc = await exerciseDocHandle.doc();

    const nameInput = createExerciseNameInput(exerciseDoc.name)
    nameInput.addEventListener('blur', () => {
        sessionHandle.change((d: Session | SessionTemplate) => {
            const exerciseUrl = getOrCreateExerciseDocUrl(gymLogHandle, nameInput.value, userId);
            if (exerciseUrl) {
                d.exercises[exerciseIndex].docUrl = exerciseUrl;
            }
        });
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
        setsListDiv.appendChild(renderSetEditor(doc, sessionHandle, userId, setTemplate, exerciseIndex, setIndex));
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

            sessionHandle.change((d: Session | SessionTemplate) => {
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
    addSetButton.onclick = () => addSetToExercise(sessionHandle, exerciseIndex);

    setsContainerDiv.append(setsLabel, setsListDiv, addSetButton);

    exerciseDiv.append(exerciseHeader, setsContainerDiv, removeButton);
    return exerciseDiv
}

function renderSetEditor(doc: Session | SessionTemplate, handle: DocHandle<Session | SessionTemplate>,
    userId: string, set: ExerciseSet, exerciseIndex: number, setIndex: number): HTMLDivElement {

    const formElements: SetLogFormElements = {
        weight: createWeightInput(set.weight_kg || 0),
        weightUnit: createWeightUnitSelect(),
        reps: createRepsInput(set.reps || 0),
        duration: createDurationInput(set.duration_seconds ? set.duration_seconds / 60 : 0),
        durationUnit: createDurationUnitSelect(),
        notes: createNotesInput(set.notes || ''),
        performedBy: createPerformerSelect(),
    };

    formElements.weight.addEventListener('blur', () => {
        handle.change((d: Session | SessionTemplate) => {
            const parsedValue = parseNumberInputValue(formElements.weight);
            if (parsedValue) {
                d.exercises[exerciseIndex].sets[setIndex].weight_kg = parsedValue;
            }
        });
    });

    formElements.reps.addEventListener('blur', () => {
        handle.change((d: Session | SessionTemplate) => {
            const parsedValue = parseNumberInputValue(formElements.weight);
            if (parsedValue) {
                d.exercises[exerciseIndex].sets[setIndex].reps = parsedValue;
            }
        });
    });

    formElements.duration.addEventListener('blur', () => {
        handle.change((d: Session | SessionTemplate) => {
            const parsedValue = parseNumberInputValue(formElements.weight);
            if (parsedValue) {
                d.exercises[exerciseIndex].sets[setIndex].duration_seconds = parsedValue;
            }
        });
    });

    formElements.notes.addEventListener('blur', () => {
        handle?.change((d: Session | SessionTemplate) => {
            d.exercises[exerciseIndex].sets[setIndex].notes = formElements.notes.value.trim() || undefined;
        });
    });

    // Create form layout
    const setDiv = createSetInputLayout(formElements, doc, userId)

    // Add close button in top right corner
    const removeSetBtn = document.createElement('button');
    removeSetBtn.className = 'close-btn';
    removeSetBtn.textContent = '×';
    removeSetBtn.title = 'Remove set';
    removeSetBtn.onclick = () => {
        handle.change((d: Session | SessionTemplate) => {
            d.exercises[exerciseIndex].sets.splice(setIndex, 1);
        });
    }
    // Assemble the complete set div
    setDiv.append(removeSetBtn);
    return setDiv;
}

function addExercise(handle: DocHandle<Session | SessionTemplate>, exercise: Exercise): void {
    handle.change((d: Session | SessionTemplate) => {
        d.exercises.push(exercise);
    })
}

function addSetToExercise(handle: DocHandle<Session | SessionTemplate>, exerciseIndex: number, set?: ExerciseSet): void {
    handle.change((d: Session | SessionTemplate) => {
        d.exercises[exerciseIndex].sets.push(
            set ? set : {}
        )
    })
}

function renderParticipantsList(session: Session): HTMLSpanElement {
    const participantsList = document.createElement('span');
    participantsList.className = 'info-item';

    let participantsString = Object.entries(session.participants)
        .map(([_, info]) => `${info.displayName}${isActive(info) ? '' : ` (left)`}`)
        .join(', ');

    participantsList.textContent = `Participants: ${participantsString}`;
    return participantsList;
}

function renderSessionInfo(session: Session): HTMLDivElement {
    const sessionInfoDiv = document.createElement('div');
    sessionInfoDiv.className = 'info-container';

    const startTimeSpan = document.createElement('span');
    const startedAt = new Date(session.startedAt);
    startTimeSpan.className = 'info-item';
    startTimeSpan.textContent = `Started: ${startedAt.toLocaleString()}`;

    sessionInfoDiv.append(renderParticipantsList(session), startTimeSpan);
    return sessionInfoDiv;
}

function renderExerciseMetaData(exercise: ExerciseDocument): HTMLDivElement {
    const metadataDiv = document.createElement('div');
    metadataDiv.className = 'info-container';

    const createdSpan = document.createElement('span');
    const createdAt = new Date(exercise.createdAt);
    createdSpan.className = 'info-item';
    createdSpan.textContent = `Created: ${createdAt.toLocaleString()}`;
    metadataDiv.appendChild(createdSpan);

    if (exercise.lastEditedAt !== exercise.createdAt) {
        const lastEditedSpan = document.createElement('span');
        const lastEditedAt = new Date(exercise.lastEditedAt);
        lastEditedSpan.className = 'info-item';
        lastEditedSpan.textContent = `Last edited: ${lastEditedAt.toLocaleString()}`;
        metadataDiv.appendChild(lastEditedSpan);
    }

    const creatorSpan = document.createElement('span');
    creatorSpan.className = 'info-item';
    creatorSpan.textContent = `Created by: ${exercise.createdBy}`;
    metadataDiv.appendChild(creatorSpan);

    if (exercise.lastEditedBy !== exercise.createdBy) {
        const editorSpan = document.createElement('span');
        editorSpan.className = 'info-item';
        editorSpan.textContent = `Last edited by: ${exercise.lastEditedBy}`;
        metadataDiv.appendChild(editorSpan);
    }
    return metadataDiv;
}

function renderExerciseInfo(exercise: ExerciseDocument): HTMLDivElement {
    const exerciseInfoDiv = document.createElement('div');
    exerciseInfoDiv.className = 'info-container';

    // Exercise name header
    const nameHeader = document.createElement('h3');
    nameHeader.className = 'exercise-name';
    nameHeader.textContent = exercise.name;
    exerciseInfoDiv.append(nameHeader);

    const metaDataDiv = renderExerciseMetaData(exercise);
    metaDataDiv.appendChild(renderTags(exercise));
    exerciseInfoDiv.appendChild(metaDataDiv);

    if (exercise.notes && exercise.notes.trim()) {
        const notesDiv = document.createElement('div');
        notesDiv.className = 'exercise-notes-section';

        const notesLabel = document.createElement('h4');
        notesLabel.textContent = 'Notes';
        notesLabel.className = 'exercise-notes-label';

        const notesContent = document.createElement('p');
        notesContent.className = 'exercise-notes-content';
        notesContent.textContent = exercise.notes;

        notesDiv.appendChild(notesLabel);
        notesDiv.appendChild(notesContent);
        exerciseInfoDiv.appendChild(notesDiv);
    }
    return exerciseInfoDiv;
}

function renderTags(doc: ExerciseDocument): HTMLDivElement {
    const tagsContainer = document.createElement('div');
    tagsContainer.className = 'tags-container';

    doc.tags.forEach(tag => {
        const tagDiv = document.createElement('div');
        tagDiv.className = 'tag';

        const tagSpan = document.createElement('span');
        tagSpan.className = 'tag-label';
        tagSpan.textContent = tag;
        tagDiv.appendChild(tagSpan);
        tagsContainer.appendChild(tagDiv);
    });

    return tagsContainer;
}

function renderTagsEditor(doc: ExerciseDocument, handle: DocHandle<ExerciseDocument>, userId: string): HTMLDivElement {
    const tagEditorContainer = document.createElement('div');
    const tagContainer = document.createElement('div');
    tagContainer.className = 'tags-container';

    doc.tags.forEach(tag => {
        const tagDiv = document.createElement('div');
        tagDiv.className = 'tag';

        const tagSpan = document.createElement('span');
        tagSpan.className = 'tag-label';
        tagSpan.textContent = tag;
        tagDiv.appendChild(tagSpan);

        const removeTagBtn = document.createElement('button');
        removeTagBtn.className = 'btn-remove-tag';
        removeTagBtn.textContent = 'x'
        removeTagBtn.setAttribute('aria-label', `Remove ${tag} tag`);
        removeTagBtn.onclick = () => {
            handle.change((d: ExerciseDocument) => {
                d.tags = d.tags.filter((t) => t !== tag);
            });
        };

        tagDiv.appendChild(removeTagBtn);
        tagContainer.appendChild(tagDiv);
    });

    const tagInputRow = createFormRow();
    const tagInput = createTextInput('', 'New Tag...', 'exercise-name-input');
    const addTagBtn = document.createElement('button');
    addTagBtn.textContent = 'Add Tag';
    addTagBtn.className = 'ok-btn';
    addTagBtn.onclick = () => {
        handle.change((d: ExerciseDocument) => {
            const newTag = tagInput.value.trim();
            if (!d.tags.includes(newTag)) {
                d.tags.push(tagInput.value);
                d.lastEditedAt = new Date().toISOString();
                d.lastEditedBy = userId;
            }
        });
    };
    tagInputRow.append(tagInput, addTagBtn);

    tagEditorContainer.append(tagContainer, tagInputRow)

    return tagEditorContainer;
}

async function renderActiveSession(gymLog: GymLog, gymLogHandle: DocHandle<GymLog>, sessionHandle: DocHandle<Session>): Promise<void> {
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
    copyBtn.className = 'copy-btn'
    copyBtn.textContent = 'Share';
    copyBtn.addEventListener('click', copySessionUrl);

    header.append(title, copyBtn);

    // Create session info
    const session = await sessionHandle.doc()
    const sessionInfo = renderSessionInfo(session);

    // Create main content based on session type
    let mainContent: HTMLDivElement;
    if (session.template) {
        const templateHandle = await repo.find<SessionTemplate>(session.template);
        const template = await templateHandle.doc();
        mainContent = await renderTemplateBasedSessionContent(sessionHandle, template, gymLog, gymLogHandle);
    } else {
        mainContent = renderFreeFormSessionContent(session, sessionHandle, gymLog, gymLogHandle);
    }

    activeSessionDiv.append(header, sessionInfo, mainContent);
}
async function renderTemplateBasedSessionContent(sessionHandle: DocHandle<Session>, template: SessionTemplate, gymLog: GymLog, gymLogHandle: DocHandle<GymLog>): Promise<HTMLDivElement> {
    const session = await sessionHandle.doc();
    const contentDiv = document.createElement('div');

    // Template name display
    const templateInfo = document.createElement('div');
    templateInfo.innerHTML = `Template: <span>${template.name}</span>`;

    // Exercises container
    const exercisesContainer = document.createElement('div');

    template.exercises.forEach(async (exerciseTemplate) => {
        const templateName = getExerciseName(exerciseTemplate.docUrl);

        const exerciseDiv = document.createElement('div');
        exerciseDiv.className = 'template-exercise-container';
        exerciseDiv.style.cssText = 'margin: 20px 0; padding: 15px; border: 2px solid #ddd; border-radius: 8px; background: #f9f9f9;';

        const exerciseTitle = document.createElement('h3');
        exerciseTitle.textContent = templateName;
        exerciseDiv.appendChild(exerciseTitle);

        const completedExercise = session.exercises.find(async ex => (getExerciseName(ex.docUrl)) === templateName);
        const completedSets = completedExercise?.sets || [];

        exerciseTemplate.sets.forEach((setTemplate, setIndex) => {
            const setDiv = document.createElement('div');
            const isCompleted = setIndex < completedSets.length;

            setDiv.className = 'template-set';
            setDiv.style.cssText = `margin: 10px 0; padding: 15px; border: 1px solid ${isCompleted ? '#28a745' : '#ccc'}; border-radius: 5px; background: ${isCompleted ? '#d4edda' : 'white'};`;

            if (!isCompleted) {
                const setForm = createTemplateSetForm(setTemplate, templateName, session, sessionHandle, gymLogHandle, gymLog.userId);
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

function createWeightInput(value: number): HTMLInputElement {
    return createNumberInput(value, 'set-input-field set-input-field--weight')
}
function createRepsInput(value: number): HTMLInputElement {
    return createNumberInput(value, 'set-input-field set-input-field--reps')
}
function createDurationInput(value: number): HTMLInputElement {
    return createNumberInput(value, 'set-input-field set-input-field--duration')
}

function createDurationUnitSelect(): HTMLSelectElement {
    return createSelectInput(['s', 'm', 'h'], 'm', 'set-input-select')
}

function createWeightUnitSelect(): HTMLSelectElement {
    return createSelectInput(['kg', 'lb'], 'kg', 'set-input-select')
}

function createNotesInput(value?: string): HTMLInputElement {
    return createTextInput(value || '', 'Optional notes...', 'set-input-field set-input-field--notes');
}

function createSetInputLayout(formElements: SetLogFormElements, session: Session | SessionTemplate, userId: string): HTMLDivElement {
    const form = document.createElement('div');
    form.className = 'container';

    const setInputsRow = document.createElement('div');
    setInputsRow.className = 'set-input-row';

    const weightGroup = createInputGroup('🏋️', [formElements.weight, formElements.weightUnit]);
    const repsGroup = createInputGroup(' x ', [formElements.reps]);
    const durationGroup = createInputGroup('⏱️', [formElements.duration, formElements.durationUnit]);

    setInputsRow.append(weightGroup, repsGroup, durationGroup);

    const notesRow = document.createElement('div');
    notesRow.className = 'set-input-row';
    const notesGroup = createInputGroup('📝', [formElements.notes]);
    notesRow.append(notesGroup);

    form.append(setInputsRow, notesRow)

    if (isSession(session)) {
        const participantOptions = generateParticipantOptions(session, userId);
        if (participantOptions.length > 1) {
            const performerSelectGroup = createInputGroup('Performed by:', [formElements.performedBy!])
            performerSelectGroup.append(...participantOptions);
            form.append(performerSelectGroup);
        }
    }
    return form;

}

function createTemplateSetForm(setTemplate: ExerciseSet, exerciseName: string, session: Session, sessionHandle: DocHandle<Session>, gymLogHandle: DocHandle<GymLog>, userId: string): HTMLDivElement {
    const formContainer = document.createElement('div');
    formContainer.style.cssText = 'display: flex; align-items: center; gap: 15px;';

    // Checkbox
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.style.cssText = 'transform: scale(1.5); flex-shrink: 0;';

    // Create form inputs (reuse your existing input creation logic)
    const formElements: SetLogFormElements = {
        weight: createWeightInput(setTemplate.weight_kg || 0),
        weightUnit: createWeightUnitSelect(),
        reps: createRepsInput(setTemplate.reps || 0),
        duration: createDurationInput(setTemplate.duration_seconds ? Math.floor(setTemplate.duration_seconds / 60) : 0),
        durationUnit: createDurationUnitSelect(),
        notes: createNotesInput(setTemplate.notes),
    };

    const inputsContainer = createSetInputLayout(formElements, session, userId)
    inputsContainer.style.marginBottom = '0rem'; // Override style for better spacing inside checkbox container

    // Checkbox handler
    checkbox.addEventListener('change', () => {
        if (checkbox.checked) {
            // Capture the current input
            const setData = createSetDataFromForm(formElements, userId)
            if (!setData) {
                return;
            }
            // This might trigger a re-render via adding a new exerciseUrl to the mainDoc.
            const exerciseUrl = getOrCreateExerciseDocUrl(gymLogHandle, exerciseName, userId);
            if (!exerciseUrl) {
                return;
            }
            logSet(setData, exerciseUrl, sessionHandle)
            // Re-render this section or mark as completed
            formContainer.style.display = 'none'; // Simple approach
        }
    });

    formContainer.append(checkbox, inputsContainer);
    return formContainer;
}

function createNumberInput(value: number, className?: string): HTMLInputElement {
    const input = document.createElement('input');

    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);

    if (isIOS) {
        // iOS: Use text input to get raw access to user input
        input.type = 'text';
        input.inputMode = 'decimal';
        input.pattern = '[0-9]*[.,]?[0-9]*';
    } else {
        // Other platforms: Use number input
        input.type = 'number';
        input.step = '0.5';
        input.lang = 'en-150'; // Support both , and . separators
    }

    input.value = value.toString();
    if (className) input.className = className;
    return input;
}

function parseNumberInputValue(input: HTMLInputElement): number | null {
    if (input.type === 'number') {
        // For number inputs, use valueAsNumber
        return isNaN(input.valueAsNumber) ? null : input.valueAsNumber;
    } else {
        // For text inputs (iOS), normalize comma to period
        const normalized = input.value.replace(',', '.');
        const parsed = parseFloat(normalized);
        return isNaN(parsed) ? null : parsed;
    }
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

function createPerformerSelect(): HTMLSelectElement {
    const select = document.createElement('select');
    select.className = 'set-input-select';
    return select;
}

function createInputGroup(label: string, inputs: HTMLElement[]): HTMLDivElement {
    const group = document.createElement('div');
    group.className = 'set-input-group';

    const labelElement = document.createElement('label');
    labelElement.textContent = label;
    labelElement.className = 'set-input-label';

    group.append(labelElement, ...inputs);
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

function renderFreeFormSessionContent(session: Session, sessionHandle: DocHandle<Session>, gymLog: GymLog, gymLogHandle: DocHandle<GymLog>): HTMLDivElement {
    const contentDiv = document.createElement('div');

    const exerciseNameInput = createExerciseNameInput();

    contentDiv.append(createInputGroup("Exercise: ", [exerciseNameInput]));

    // Create form elements using helper functions
    const formElements: SetLogFormElements = {
        weight: createWeightInput(0),
        weightUnit: createWeightUnitSelect(),
        reps: createRepsInput(0),
        duration: createDurationInput(0),
        durationUnit: createDurationUnitSelect(),
        notes: createNotesInput(''),
        performedBy: createPerformerSelect()
    };

    // Log set form
    const logSetSection = document.createElement('div');

    const form = createSetInputLayout(formElements, session, gymLog.userId);

    const logSetButton = document.createElement('button');
    logSetButton.textContent = 'Log Set';
    logSetButton.addEventListener('click', () => {
        // Capture the current input
        const setData = createSetDataFromForm(formElements, gymLog.userId)
        if (!setData) {
            return;
        }
        // This might trigger a re-render via adding a new exerciseUrl to the mainDoc.
        const exerciseUrl = getOrCreateExerciseDocUrl(gymLogHandle, exerciseNameInput.value, gymLog.userId);
        if (!exerciseUrl) {
            return;
        }
        logSet(setData, exerciseUrl, sessionHandle)
    });

    form.append(logSetButton);
    logSetSection.append(form);

    const completeButton = document.createElement('button');
    completeButton.textContent = 'Done';
    completeButton.style.background = '#28a745';
    completeButton.addEventListener('click', completeSession);

    // Exercises display
    const completedExercisesContainer = document.createElement('div');
    session.exercises.forEach(async (exercise) => {
        completedExercisesContainer.appendChild(await renderExerciseDisplay(exercise, session));
    });

    contentDiv.append(logSetSection, completeButton, completedExercisesContainer);
    return contentDiv;
}

function renderExerciseDisplay(exercise: Exercise, doc: Session | SessionTemplate): HTMLDivElement {
    const exerciseDiv = document.createElement('div');
    exerciseDiv.className = 'exercise';

    const exerciseTitle = document.createElement('h3');
    exerciseTitle.className = 'container-header';
    exerciseTitle.textContent = getExerciseName(exercise.docUrl);
    exerciseDiv.appendChild(exerciseTitle);

    if (isSession(doc)) {
        exercise.sets.forEach((set, index) => {
            exerciseDiv.appendChild(renderCompletedSet(set, index, doc));
        });
    } else {
        exercise.sets.forEach((set, index) => {
            exerciseDiv.appendChild(renderPlannedSet(set, index));
        });

    }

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
        notesDiv.textContent = `${set.notes}`;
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
    return parts.length > 0 ? parts.join(' × ') : 'No target specified';
}

function createSetDataFromForm(formElements: SetLogFormElements, userId: string): ExerciseSet | null {

    const weightValue = parseNumberInputValue(formElements.weight);
    const weightUnit = formElements.weightUnit.value;
    const reps = parseNumberInputValue(formElements.reps);
    const durationValue = parseNumberInputValue(formElements.duration);
    const durationUnit = formElements.durationUnit.value;
    const notes = formElements.notes.value.trim() || undefined;
    const performedBy = formElements.performedBy ? formElements.performedBy.value : userId;

    // Convert to SI units
    const weight = weightValue ? convertWeightToKg(weightValue, weightUnit) : undefined;
    const duration = durationValue ? convertDurationToSeconds(durationValue, durationUnit) : undefined;

    if (!weight && !reps && !duration) {
        alert("Enter at least weight, reps, or duration!");
        return null;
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
    return setData;

}

function logSet(set: ExerciseSet, exerciseUrl: AutomergeUrl, sessionHandle: DocHandle<Session>): void {

    sessionHandle.change((d: Session) => {
        let exercise = d.exercises.find(ex => ex.docUrl === exerciseUrl);
        if (exercise) {
            exercise.sets.push(set);
        } else {
            d.exercises.push({
                docUrl: exerciseUrl,
                sets: [set],
                notes: "",
            })
        }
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

    if (editingDocHandle) {
        debugInfo.editingSession = await editingDocHandle.doc();
        debugInfo.editingSessionUrl = editingDocHandle.url;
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
        scheduleRender();
    }
}

function createTemplate(): DocHandle<SessionTemplate> {
    const mainDoc = mainDocHandle!.doc();
    const now = new Date().toISOString();
    const templateHandle = repo.create<SessionTemplate>({
        name: "",
        exercises: [],
        createdBy: mainDoc.userId,
        createdAt: now,
        lastEditedAt: now,
        lastEditedBy: mainDoc.userId,
    });
    templateHandle.on('change', (_change: { doc: SessionTemplate }) => {
        console.log('Session template changed, re-rendering');
        scheduleRender();
    });

    mainDocHandle!.change((d: GymLog) => {
        d.sessionTemplates.push(templateHandle!.url)
    })
    return templateHandle;
}

function edit(docHandle: DocHandle<Session | SessionTemplate | ExerciseDocument>) {
    editingDocHandle = docHandle;
    editingDocHandle.on('change', (_change: { doc: any }) => {
        console.log('Doc was edited, re-rendering');
        scheduleRender();
    });
    scheduleRender();
}

function removeSessionTemplate(url: AutomergeUrl) {
    mainDocHandle?.change((d: GymLog) => {
        d.sessionTemplates = d.sessionTemplates.filter(templateUrl => templateUrl !== url);
    })
}

function removeExerciseDoc(url: AutomergeUrl) {
    // TODO check if existing exercises reference this
    mainDocHandle?.change((d: GymLog) => {
        d.exerciseLibrary = d.exerciseLibrary.filter(exerciseUrl => exerciseUrl !== url);
    })
}

function stopEditing(): void {
    editingDocHandle = null;
    scheduleRender();
}

async function renderTemplateList(gymLog: GymLog): Promise<HTMLDivElement> {
    const templateListDiv = document.createElement('div');
    templateListDiv.id = 'content-list';

    const templatesWithHandles = await Promise.all(gymLog.sessionTemplates.map(async (templateUrl) => {
        try {
            const templateHandle = await repo.find<SessionTemplate>(templateUrl);
            const template = await templateHandle.doc();
            return { template, templateHandle };
        } catch (error) {
            console.error('Error loading template:', error);
            return null;
        }
    }));

    templateListDiv.append(...templatesWithHandles
        .filter((item): item is { template: SessionTemplate; templateHandle: DocHandle<SessionTemplate> } => item !== null)
        .sort((a, b) => {
            return new Date(b.template.lastEditedAt).getTime() - new Date(a.template.lastEditedAt).getTime();
        })
        .map(({ template, templateHandle }) => renderDocListElement(template, templateHandle))
    );

    return templateListDiv;
}


async function renderExerciseList(gymLog: GymLog): Promise<HTMLDivElement> {
    const contentListDiv = document.createElement('div');
    contentListDiv.id = 'content-list';

    const exercisesWithHandles = await Promise.all(gymLog.exerciseLibrary.map(async (exerciseUrl) => {
        try {
            const exerciseHandle = await repo.find<ExerciseDocument>(exerciseUrl);
            const exercise = await exerciseHandle.doc();
            return { exercise: exercise, handle: exerciseHandle };
        } catch (error) {
            console.error('Error loading exercise:', error);
            return null;
        }
    }));

    contentListDiv.append(...exercisesWithHandles
        .filter((item): item is { exercise: ExerciseDocument; handle: DocHandle<ExerciseDocument> } => item !== null)
        .sort((a, b) => {
            return new Date(b.exercise.lastEditedAt).getTime() - new Date(a.exercise.lastEditedAt).getTime();
        })
        .map(({ exercise, handle }) => renderExerciseListElement(exercise, handle, gymLog))
    );

    return contentListDiv;
}


function createEditButton(sessionHandle: DocHandle<Session | SessionTemplate | ExerciseDocument>): HTMLButtonElement {
    const editButton = document.createElement('button');
    editButton.textContent = 'Edit';
    editButton.className = 'btn';
    editButton.addEventListener('click', () => edit(sessionHandle));
    return editButton;
}

function createShareButton(url: AutomergeUrl): HTMLButtonElement {
    const shareButton = document.createElement('button');
    shareButton.textContent = 'Share';
    shareButton.className = 'btn'
    shareButton.addEventListener('click', () => copyToClipboard(url));
    return shareButton;
}

function renderExerciseListElement(doc: ExerciseDocument, handle: DocHandle<ExerciseDocument>, gymLog: GymLog): HTMLDivElement {
    const templateDiv = document.createElement('div');
    templateDiv.className = 'list-item';

    const sessionHeader = document.createElement('div');
    sessionHeader.className = 'item-header';

    const headerContent = renderExerciseInfo(doc);

    const buttonContainer = document.createElement('div');
    buttonContainer.className = 'item-actions';

    const editButton = createEditButton(handle);
    const copyButton = createShareButton(handle.url);

    const replaceButton = document.createElement('button');
    replaceButton.textContent = "Replace..."
    replaceButton.onclick = () => {
        replaceExerciseFromUrlPrompt(handle.url, doc.name);
    }

    buttonContainer.append(editButton, copyButton, replaceButton)

    if (exerciseInfoCachesByDocUrl[handle.url].referencedBy.length === 0) {
        const removeButton = document.createElement('button');
        removeButton.textContent = 'Remove';
        removeButton.className = 'btn btn-danger'
        removeButton.addEventListener('click', () => removeExerciseDoc(handle.url));
        buttonContainer.append(removeButton);
    }

    sessionHeader.append(headerContent, buttonContainer)
    templateDiv.append(sessionHeader)
    //, renderExerciseDetails(doc));

    return templateDiv;
}

function renderDocListElement(doc: Session | SessionTemplate, sessionHandle: DocHandle<Session | SessionTemplate>): HTMLDivElement {
    const templateDiv = document.createElement('div');
    templateDiv.className = 'list-item';

    const sessionHeader = document.createElement('div');
    sessionHeader.className = 'item-header';

    let headerContent: HTMLDivElement;
    if (isSession(doc)) {
        headerContent = renderSessionInfo(doc);
    } else {
        headerContent = document.createElement('div');
        headerContent.style.fontWeight = 'bold';
        headerContent.textContent = doc.name;
    }

    const buttonContainer = document.createElement('div');
    buttonContainer.className = 'item-actions';

    if (isSessionTemplate(doc)) {
        const startButton = document.createElement('button');
        startButton.textContent = 'Start';
        startButton.addEventListener('click', () => startSessionFromTemplate(sessionHandle.url));
        buttonContainer.append(startButton);
    }

    const editButton = createEditButton(sessionHandle);
    const copyButton = createShareButton(sessionHandle.url);

    const removeButton = document.createElement('button');
    removeButton.textContent = 'Remove';
    removeButton.className = 'btn btn-danger'
    if (isSession(doc)) {
        removeButton.addEventListener('click', () => {
            mainDocHandle?.change((d) => {
                const indexToRemove = d.completedSessions.findIndex(val => val == sessionHandle.url);
                d.completedSessions.splice(indexToRemove, 1);
            })
        });
    } else {
        removeButton.addEventListener('click', () => removeSessionTemplate(sessionHandle.url));
    }

    buttonContainer.append(editButton, copyButton, removeButton);
    sessionHeader.append(headerContent, buttonContainer)
    templateDiv.append(sessionHeader, renderExerciseDetails(doc));

    return templateDiv;
}

function renderExerciseDetails(session: Session | SessionTemplate): HTMLDetailsElement {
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
    completedSessionList.id = 'content-list';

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
        }).map(sessionData => renderDocListElement(sessionData.session, sessionData.handle)))
    return completedSessionList;
}

function promptUrlInput(text: string, placeholder: string): AutomergeUrl | null {
    const urlInput = prompt(text, placeholder);
    if (!urlInput) {
        return null;
    }

    const url = urlInput.trim();
    if (!isValidAutomergeUrl(url)) {
        alert('Please enter a valid template URL');
        return null;
    }
    return url;
}

function loadTemplateFromUrlPrompt() {
    const maybeUrl = promptUrlInput("Enter Plan URL", "automerge:...");
    if (!maybeUrl) {
        return;
    }

    mainDocHandle!.change((d: GymLog) => {
        if (!d.sessionTemplates.includes(maybeUrl)) {
            d.sessionTemplates.push(maybeUrl);
        }
    });
}

function loadExerciseFromUrlPrompt() {
    const maybeUrl = promptUrlInput("Enter Exercise URL", "automerge:...");
    if (!maybeUrl) {
        return;
    }

    mainDocHandle!.change((d: GymLog) => {
        if (!d.exerciseLibrary.includes(maybeUrl)) {
            d.exerciseLibrary.push(maybeUrl);
        }
    });
}

async function replaceExerciseFromUrlPrompt(existingUrl: AutomergeUrl, existinExerciseName: string) {
    const newUrl = promptUrlInput("Enter Exercise URL", "automerge:...");
    if (!newUrl) {
        return;
    }

    try {
        // Validate new URL is accessible
        await repo.find<ExerciseDocument>(newUrl);
    } catch {
        alert(`Exercise URL: ${newUrl} is inaccessible.`)
        return;
    }

    // Show warning and get confirmation
    const confirmed = confirm(
        `Replace "${existinExerciseName}"?\n\n` +
        `This will:\n` +
        `• Replace this exercise in ALL your workouts and templates\n` +
        `• Delete your current exercise settings and notes\n` +
        `• Use the shared exercise going forward\n\n` +
        `This cannot be undone. Continue?`);

    if (!confirmed) return;

    const referencingHandles = await Promise.all(
        exerciseInfoCachesByDocUrl[existingUrl].referencedBy
            .map(async (url) => {
                try {
                    return await repo.find<Session | SessionTemplate>(url);
                } catch {
                    return null;
                }
            }));

    referencingHandles
        .filter((handle) => handle !== null)
        .forEach((handle) => {
            handle.change((d: Session | SessionTemplate) => {
                d.exercises.forEach((exercise) => {
                    if (exercise.docUrl == existingUrl) {
                        exercise.docUrl = newUrl;
                    }
                })
            })
        })

    mainDocHandle!.change((d: GymLog) => {
        if (!d.exerciseLibrary.includes(newUrl)) {
            const idx = d.exerciseLibrary.findIndex((url) => url == existingUrl);
            d.exerciseLibrary[idx] = newUrl;
        }
    });
}

function copyToClipboard(text: string): void {
    navigator.clipboard.writeText(text).then(() => {
        alert('Template URL copied to clipboard!');
    }).catch((_err: unknown) => {
        prompt('Copy this template URL:', text);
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
window.editSession = edit;
window.stopEditingTemplate = stopEditing;
window.loadTemplateFromUrlPrompt = loadTemplateFromUrlPrompt;
window.startSessionFromTemplate = startSessionFromTemplate;
window.copyTemplateUrl = copyToClipboard;


async function performMigrations(mainDocHandle: DocHandle<GymLog>, repo: Repo): Promise<void> {
    const gymLog = await mainDocHandle.doc();
    const currentVersion = gymLog.schemaVersion || 1; // Default to v1 for existing docs

    if (currentVersion === CURRENT_SCHEMA_VERSION) {
        return;
    }

    if (currentVersion > CURRENT_SCHEMA_VERSION) {
        alert('Document schema is newer than app version - this might cause issues');
        return;
    }

    for (let version = currentVersion + 1; version <= CURRENT_SCHEMA_VERSION; version++) {

        if (!(version in migrationFunctionsByVersion)) {
            throw new Error(`Missing migration function to schema version ${version}`)
        }

        await migrationFunctionsByVersion[version](mainDocHandle, repo)
        console.log(`Migrated to version ${version}`);
    }

    console.log('Migration completed successfully');
}


type Migration = (mainDocHandle: DocHandle<GymLog>, repo: Repo) => Promise<void>;

const migrationFunctionsByVersion: Record<number, Migration> = {
    2: migrateV1ToV2,
    3: migrateV2ToV3,
}

function isObject(value: any): value is Record<string, any> {
    return value !== null &&
        typeof value === 'object' &&
        !Array.isArray(value);
}

function updateObject<T extends Record<string, any>>(
    original: T,
    updated: T
): void {
    const mutableOriginalRef = original as Record<string, any>;

    // Remove keys that don't exist in new data
    for (const key in original) {
        if (!(key in updated)) {
            delete mutableOriginalRef[key];
        }
    }

    // Add/update keys from new data
    Object.entries(updated).forEach(([key, value]) => {
        if (value === undefined) {
            return;
        }

        if (!(key in original)) {
            // New key - direct assignment
            mutableOriginalRef[key] = JSON.parse(JSON.stringify(value));
        } else if (isObject(value) && isObject(original[key])) {
            // Recursive update for nested objects
            updateObject(original[key], value);
        } else if (original[key] !== value) {
            // Value changed
            mutableOriginalRef[key] = JSON.parse(JSON.stringify(value));
        }
        // If values are identical, do nothing
    });
}

// V1 -> V2
interface SessionV1 {
    name: string;
    participants: Record<string, ParticipantInfo>; // userId -> info
    exercises: Exercise[];
    startedAt: string;
    createdBy: string; // userid
    completedAt?: string;
    template: AutomergeUrl | null;
}

function sessionV1ToCurrent(session: SessionV1): Session {
    return {
        participants: session.participants,
        exercises: session.exercises,
        startedAt: session.startedAt,
        createdBy: session.createdBy,
        lastEditedAt: session.startedAt,
        lastEditedBy: session.createdBy,
        completedAt: session.completedAt,
        template: session.template,
    }
}

function sessionV1ToSessionTemplate(session: SessionV1): SessionTemplate {
    return {
        name: session.name,
        exercises: session.exercises,
        createdAt: session.startedAt,
        createdBy: session.createdBy,
        lastEditedAt: session.startedAt,
        lastEditedBy: session.createdBy,
    }
}

async function migrateV1ToV2(handle: DocHandle<GymLog>, repo: Repo) {
    const gymLog = await handle.doc();

    gymLog.completedSessions.forEach(async (sessionUrl) => {
        const sessionHandle = await repo.find<SessionV1>(sessionUrl);
        sessionHandle.change((d: any) => {
            updateObject(d, sessionV1ToCurrent(d as SessionV1))
        });
    })

    gymLog.sessionTemplates.forEach(async (sessionUrl) => {
        const sessionHandle = await repo.find<SessionV1>(sessionUrl);
        sessionHandle.change((d: any) => {
            updateObject(d, sessionV1ToSessionTemplate(d as SessionV1))
        });
    });

    handle.change((d: GymLog) => {
        d.schemaVersion = 2;
    });
}

// V2 -> V3

interface GymLogV2 {
    schemaVersion: number;
    userId: string;
    displayName: string;
    currentSessionUrl: AutomergeUrl | null;
    completedSessions: AutomergeUrl[];
    createdAt: string;
    sessionTemplates: AutomergeUrl[];
}

interface ExerciseV2 {
    name: string;
    sets: ExerciseSet[];
    notes?: string;
}

function gymlogV2ToV3(gymLog: GymLogV2, exerciseLibrary: AutomergeUrl[]): GymLog {
    return {
        schemaVersion: 3,
        userId: gymLog.userId,
        displayName: gymLog.displayName,
        currentSessionUrl: gymLog.currentSessionUrl,
        completedSessions: gymLog.completedSessions,
        createdAt: gymLog.createdAt,
        sessionTemplates: gymLog.sessionTemplates,
        exerciseLibrary: exerciseLibrary,
    }
}

function exerciseV2ToV3(exercise: ExerciseV2, exerciseDoc: AutomergeUrl): Exercise {
    return {
        sets: [...exercise.sets],
        notes: exercise.notes || "",
        docUrl: exerciseDoc,
    }
}

async function migrateV2ToV3(handle: DocHandle<GymLog>, repo: Repo) {
    const gymLog = await handle.doc();

    let currentSession: Session | null = null;
    if (gymLog.currentSessionUrl) {
        const currentSessionHandle = await repo.find<Session>(gymLog.currentSessionUrl)
        currentSession = await currentSessionHandle.doc();
    }

    const allUrls = [
        ...(gymLog.completedSessions),
        ...(gymLog.sessionTemplates),
        ...(gymLog.currentSessionUrl ? [gymLog.currentSessionUrl] : []),
    ];

    const now = new Date().toISOString();
    const exerciseDocsByName: Record<string, DocHandle<ExerciseDocument>> = {};

    await Promise.all(allUrls.map(async (sessionUrl) => {
        try {
            const sessionHandle = await repo.find<Session | SessionTemplate>(sessionUrl);
            sessionHandle.change((session: Session | SessionTemplate) => {
                session.exercises.forEach((exercise: any) => {
                    if (!(exercise.name in exerciseDocsByName)) {
                        exerciseDocsByName[exercise.name] = repo.create<ExerciseDocument>({
                            name: exercise.name,
                            createdAt: now,
                            lastEditedAt: now,
                            createdBy: gymLog.userId,
                            lastEditedBy: gymLog.userId,
                            notes: "",
                            tags: [],
                        });
                    }
                    updateObject(exercise, exerciseV2ToV3(exercise, exerciseDocsByName[exercise.name].url))
                })
            });
        } catch (error) {
            console.warn('Failed to load session:', sessionUrl, error);
        }
    }));

    handle.change((d: GymLog) => {
        updateObject(d, gymlogV2ToV3(d, Object.values(exerciseDocsByName).map(handle => handle.url)));
    });
}