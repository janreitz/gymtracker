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
}

// Templates for workout plans
interface SessionTemplate {
    name: string;
    createdBy: string;
    createdAt: string;
    exercises: Record<string, ExerciseTemplate>;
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
    completedSessions: Record<AutomergeUrl, Session>;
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
        showLoginScreen: () => void;
        startNewSession: () => void;
        joinSessionBtnHandler: () => void;
        logSet: () => void;
        showDebugInfo: () => void;
        clearData: () => void;
        completeSession: () => void;
        copySessionUrl: () => void;
        copyMainDocumentUrl: () => void;
        showTemplateSelector: () => void;
        hideTemplateSelector: () => void;
        showTemplateCreator: () => void;
        hideTemplateCreator: () => void;
        addExerciseToTemplate: () => void;
        saveTemplate: () => void;
        loadTemplateFromUrl: () => void;
        startSessionFromTemplate: (templateUrl: AutomergeUrl) => void;
        handleTemplateSetCheckbox: (setId: string, isChecked: boolean) => Promise<void>;
        addSetToTemplateExercise: (exerciseId: string) => void;
        copyTemplateUrl: (templateUrl: string) => void;
    }
}

const repo = new Repo({
    network: [new WebSocketClientAdapter("wss://sync.automerge.org")],
    storage: new IndexedDBStorageAdapter(),
});

let mainDocHandle: DocHandle<GymLog> | null = null;
let sessionHandle: DocHandle<Session> | null = null;
let currentTemplateHandle: DocHandle<SessionTemplate> | null = null;
let templateExerciseCounter = 0;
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
    render();
}

async function createMainDocument(username: string): Promise<void> {
    console.log('Creating new main document');
    mainDocHandle = repo.create<GymLog>({
        completedSessions: {},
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

    if (!usernameInput) {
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
        startedAt: now
    });
    registerSession(sessionHandle);
}

async function joinSessionBtnHandler() {
    const joinSessionUrlInputElement = document.getElementById('join-session-url-input') as HTMLInputElement;
    const joinSessionUrlInput = joinSessionUrlInputElement.value.trim();
    if (!isValidAutomergeUrl(joinSessionUrlInput)) {
        alert('Please enter a session URL with shape: `automerge:<uuid>)');
        return;
    }
    joinSession(joinSessionUrlInput);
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

    console.log('Started new session:', sessionHandle.url);
}

function isActive(participant: ParticipantInfo): boolean {
    return participant.leftAt === null;
}

// Get active participants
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

    const sessionDoc: Session = await sessionHandle.doc();

    mainDocHandle.change((d: GymLog) => {
        d.completedSessions[sessionUrl] = {
            participants: sessionDoc.participants,
            exercises: sessionDoc.exercises, // I'm pretty sure no deep copying is neede, because docs are references to immutable values
            startedAt: sessionDoc.startedAt,
            completedAt: now
        };
        d.currentSessionUrl = null
    });

    // Clean up document if no more active participants participant
    // TODO this might be a problem if other participants joined in the meantime?
    if (getActiveParticipants(sessionDoc).length === 0) {
        sessionHandle.delete();
    }

    sessionHandle = null;
    currentTemplateHandle = null;
    console.log('Session completed and archived');
}

function getKnownExercises(mainDoc: GymLog, sessionDoc: Session | null): string[] {
    const exerciseNames = new Set<string>();

    // Extract from completed sessions
    if (mainDoc.completedSessions) {
        Object.values(mainDoc.completedSessions).forEach(session => {
            Object.keys(session.exercises).forEach(name => {
                exerciseNames.add(name);
            });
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

    const doc: GymLog = await mainDocHandle!.doc();

    const setData: ExerciseSet = {
        loggedAt: new Date().toISOString(),
        loggedBy: doc.userId,
        performedBy: performedBy || doc.userId
    };

    if (weight) setData.weight_kg = weight;
    if (reps) setData.reps = reps;
    if (duration) setData.duration_seconds = duration;
    if (notes) setData.notes = notes;

    // sessionHandle must be valid, otherwise logSet is unavailable
    sessionHandle!.change((d: Session) => {
        if (!d.exercises[exerciseName]) {
            d.exercises[exerciseName] = { sets: [] };
        }
        d.exercises[exerciseName].sets.push(setData);
    });
}

async function render(): Promise<void> {
    if (!mainDocHandle) {
        showLoginScreen();
        return;
    }

    if (!mainDocHandle.isReady()) {
        showLoadingScreen();
        return;
    }

    showLoggedInApp();

    const doc: GymLog = await mainDocHandle.doc();

    document.getElementById('current-user')!.textContent = doc.displayName;;
    (document.getElementById('main-document-url') as HTMLInputElement).value = mainDocHandle.url;

    if (!sessionHandle || !sessionHandle.isReady()) {
        let activeSessionElement = document.getElementById('active-session-div');
        if (activeSessionElement) activeSessionElement.style.display = 'none';
        let templateSessionElement = document.getElementById('template-based-session-div');
        if (templateSessionElement) templateSessionElement.style.display = 'none';
        let sessionSetupElement = document.getElementById('session-setup-div');
        if (sessionSetupElement) sessionSetupElement.style.display = 'inline-block';
        return;
    }

    const sessionDoc: Session = await sessionHandle.doc();
    
    // Show template-based UI if we have a current template
    if (currentTemplateHandle && currentTemplateHandle.isReady()) {
        let activeSessionElement = document.getElementById('active-session-div');
        if (activeSessionElement) activeSessionElement.style.display = 'none';
        let templateSessionElement = document.getElementById('template-based-session-div');
        if (templateSessionElement) templateSessionElement.style.display = 'inline-block';
        let sessionSetupElement = document.getElementById('session-setup-div');
        if (sessionSetupElement) sessionSetupElement.style.display = 'none';
        
        await renderTemplateBasedSession(sessionDoc);
        return;
    }

    // Show regular session UI
    let activeSessionElement = document.getElementById('active-session-div');
    if (activeSessionElement) activeSessionElement.style.display = 'inline-block';
    let templateSessionElement = document.getElementById('template-based-session-div');
    if (templateSessionElement) templateSessionElement.style.display = 'none';
    let sessionSetupElement = document.getElementById('session-setup-div');
    if (sessionSetupElement) sessionSetupElement.style.display = 'none';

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

    // Update exercise suggestions from completed sessions
    const exerciseInput = document.getElementById('set-exercise') as HTMLInputElement | null;
    const exerciseDatalist = document.getElementById('exercise-suggestions') as HTMLDataListElement | null;

    if (exerciseInput && exerciseDatalist) {
        const knownExercises = getKnownExercises(doc, sessionDoc);

        exerciseDatalist.innerHTML = '';
        knownExercises.forEach(exerciseName => {
            const option = document.createElement('option');
            option.value = exerciseName;
            exerciseDatalist.appendChild(option);
        });
    }

    // Update "Performed By" dropdown with session participants
    const performedBySelect = document.getElementById('set-performed-by') as HTMLSelectElement;
    if (performedBySelect) {
        performedBySelect.innerHTML = '<option value="">Select participant...</option>';

        // Add all session participants as options
        Object.entries(sessionDoc.participants).filter(([_, info]) => info.leftAt === null)
            .forEach(([userId, info]) => {
                const option = document.createElement('option');
                option.value = userId;
                option.textContent = info.displayName;
                // Set current user as default selection
                if (userId === doc.userId) {
                    option.selected = true;
                }
                performedBySelect.appendChild(option);
            });
    }

    // Render exercises and sets
    const container = document.getElementById('exercises-container')!;
    container.innerHTML = '';

    if (sessionDoc.exercises) {
        Object.entries(sessionDoc.exercises).forEach(([exerciseName, exerciseData]) => {
            const exerciseDiv = document.createElement('div');
            exerciseDiv.className = 'exercise';

            let html = `<h3>${exerciseName}</h3>`;

            if (exerciseData.sets && exerciseData.sets.length > 0) {
                exerciseData.sets.forEach((set, index) => {
                    const setInfo: string[] = [];
                    if (set.weight_kg) setInfo.push(`${set.weight_kg.toFixed(1)}kg`);
                    if (set.reps) setInfo.push(`${set.reps} reps`);
                    if (set.duration_seconds) {
                        const seconds = set.duration_seconds;
                        if (seconds >= 3600) {
                            const hours = Math.floor(seconds / 3600);
                            const mins = Math.floor((seconds % 3600) / 60);
                            const secs = seconds % 60;
                            setInfo.push(`${hours}h ${mins}m ${secs}s`);
                        } else if (seconds >= 60) {
                            const mins = Math.floor(seconds / 60);
                            const secs = seconds % 60;
                            setInfo.push(`${mins}m ${secs}s`);
                        } else {
                            setInfo.push(`${seconds}s`);
                        }
                    }

                    // Show performedBy if different from loggedBy
                    const performedByName: string = sessionDoc.participants[set.performedBy].displayName;
                    const loggedByName: string = sessionDoc.participants[set.loggedBy].displayName;
                    const performedInfo = performedByName && performedByName !== loggedByName
                        ? ` (logged by ${loggedByName}) `
                        : '';

                    html += `
                                <div class="set">
                                    <span>Set ${index + 1}: ${setInfo.join(' × ')}${performedInfo}</span>
                                    <span>${performedByName} @ ${new Date(set.loggedAt).toLocaleTimeString()}</span>
                                </div>
                            `;

                    if (set.notes) {
                        html += `<div style="font-style: italic; color: #666; margin-left: 10px;">Notes: ${set.notes}</div>`;
                    }
                });
            } else {
                html += '<div style="color: #999;">No sets logged yet</div>';
            }

            exerciseDiv.innerHTML = html;
            container.appendChild(exerciseDiv);
        });
    }
}

// State transition functions
function showLoginScreen(): void {
    const loadingScreen = document.getElementById('loading-screen');
    const userSetup = document.getElementById('user-setup');
    const appContent = document.getElementById('app-content');

    if (loadingScreen) loadingScreen.style.display = 'none';
    if (userSetup) userSetup.style.display = 'block';
    if (appContent) appContent.style.display = 'none';

    console.log('Showing login screen');
}

function showLoadingScreen(message: string = 'Loading your gym data...'): void {
    const loadingScreen = document.getElementById('loading-screen');
    const userSetup = document.getElementById('user-setup');
    const appContent = document.getElementById('app-content');

    if (loadingScreen) {
        loadingScreen.innerHTML = `
            <h2>Loading...</h2>
            <p>${message}</p>
            <div style="margin: 20px 0;">⏳ This may take a moment...</div>
        `;
        loadingScreen.style.display = 'block';
    }
    if (userSetup) userSetup.style.display = 'none';
    if (appContent) appContent.style.display = 'none';

    console.log('Showing loading screen:', message);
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
        currentTemplateHandle = null;
        render();
    }
}

// Template management functions
function showTemplateSelector(): void {
    const templateSelector = document.getElementById('template-selector');
    if (templateSelector) {
        templateSelector.style.display = 'block';
        renderTemplateList();
    }
}

function hideTemplateSelector(): void {
    const templateSelector = document.getElementById('template-selector');
    if (templateSelector) {
        templateSelector.style.display = 'none';
    }
}

function showTemplateCreator(): void {
    const templateCreator = document.getElementById('template-creator');
    if (templateCreator) {
        templateCreator.style.display = 'block';
        templateExerciseCounter = 0;
        renderTemplateBuilder();
    }
}

function hideTemplateCreator(): void {
    const templateCreator = document.getElementById('template-creator');
    if (templateCreator) {
        templateCreator.style.display = 'none';
    }
}

async function renderTemplateList(): Promise<void> {
    if (!mainDocHandle) return;
    
    const doc = await mainDocHandle.doc();
    const templateListDiv = document.getElementById('template-list');
    if (!templateListDiv) return;

    templateListDiv.innerHTML = '';
    
    if (doc.sessionTemplates && doc.sessionTemplates.length > 0) {
        for (const templateUrl of doc.sessionTemplates) {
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
                    <button onclick="copyTemplateUrl('${templateUrl}')" style="margin-left: 10px;">Copy URL</button>
                `;
                templateListDiv.appendChild(templateDiv);
            } catch (error) {
                console.error('Error loading template:', error);
            }
        }
    } else {
        templateListDiv.innerHTML = '<div style="color: #666; font-style: italic;">No templates created yet</div>';
    }
}

function addExerciseToTemplate(): void {
    const exercisesBuilder = document.getElementById('template-exercises-builder');
    if (!exercisesBuilder) return;

    const exerciseId = `template-exercise-${templateExerciseCounter++}`;
    
    const exerciseDiv = document.createElement('div');
    exerciseDiv.className = 'template-exercise';
    exerciseDiv.style.cssText = 'margin: 15px 0; padding: 15px; border: 1px solid #ddd; border-radius: 5px; background: #f9f9f9;';
    exerciseDiv.innerHTML = `
        <div class="form-row">
            <label>Exercise Name:</label>
            <input type="text" class="template-exercise-name" placeholder="Bench Press" />
            <button onclick="this.parentElement.parentElement.remove()" style="margin-left: 10px;">Remove</button>
        </div>
        <div class="template-sets-container">
            <strong>Sets:</strong>
            <div class="template-sets-list" id="${exerciseId}-sets">
                <!-- Sets will be added here -->
            </div>
            <button onclick="addSetToTemplateExercise('${exerciseId}')" style="margin-top: 5px;">Add Set</button>
        </div>
    `;
    
    exercisesBuilder.appendChild(exerciseDiv);
    
    // Add a default set
    addSetToTemplateExercise(exerciseId);
}

function addSetToTemplateExercise(exerciseId: string): void {
    const setsContainer = document.getElementById(`${exerciseId}-sets`);
    if (!setsContainer) return;

    const setDiv = document.createElement('div');
    setDiv.style.cssText = 'margin: 5px 0; padding: 10px; border: 1px solid #ccc; border-radius: 3px; background: white;';
    setDiv.innerHTML = `
        <div style="display: flex; gap: 10px; align-items: center;">
            <label>Weight:</label>
            <input type="number" class="template-set-weight" placeholder="80" step="0.5" style="width: 80px;" />
            <span>kg</span>
            
            <label>Reps:</label>
            <input type="number" class="template-set-reps" placeholder="8" style="width: 60px;" />
            
            <label>Duration:</label>
            <input type="number" class="template-set-duration" placeholder="30" style="width: 80px;" />
            <span>seconds</span>
            
            <button onclick="this.parentElement.parentElement.remove()" style="margin-left: 10px;">Remove Set</button>
        </div>
        <div style="margin-top: 5px;">
            <label>Notes:</label>
            <input type="text" class="template-set-notes" placeholder="Optional notes..." style="width: 300px;" />
        </div>
    `;
    
    setsContainer.appendChild(setDiv);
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
    const exercises: Record<string, ExerciseTemplate> = {};
    const exerciseDivs = document.querySelectorAll('.template-exercise');
    
    exerciseDivs.forEach((exerciseDiv) => {
        const nameInput = exerciseDiv.querySelector('.template-exercise-name') as HTMLInputElement;
        const exerciseName = nameInput.value.trim();
        
        if (!exerciseName) return;
        
        const sets: SetTemplate[] = [];
        const setDivs = exerciseDiv.querySelectorAll('.template-sets-list > div');
        
        setDivs.forEach((setDiv) => {
            const weightInput = setDiv.querySelector('.template-set-weight') as HTMLInputElement;
            const repsInput = setDiv.querySelector('.template-set-reps') as HTMLInputElement;
            const durationInput = setDiv.querySelector('.template-set-duration') as HTMLInputElement;
            const notesInput = setDiv.querySelector('.template-set-notes') as HTMLInputElement;
            
            const weight = parseFloat(weightInput.value) || undefined;
            const reps = parseInt(repsInput.value) || undefined;
            const duration = parseInt(durationInput.value) || undefined;
            const notes = notesInput.value.trim() || undefined;
            
            if (weight || reps || duration) {
                const setTemplate: SetTemplate = {};
                if (weight) setTemplate.weight = weight;
                if (reps) setTemplate.reps = reps;
                if (duration) setTemplate.duration_seconds = duration;
                if (notes) setTemplate.notes = notes;
                sets.push(setTemplate);
            }
        });
        
        if (sets.length > 0) {
            exercises[exerciseName] = {
                name: exerciseName,
                sets: sets
            };
        }
    });
    
    if (Object.keys(exercises).length === 0) {
        alert('Please add at least one exercise with sets');
        return;
    }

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
    hideTemplateCreator();
}

async function loadTemplateFromUrl(): Promise<void> {
    const templateUrlInput = document.getElementById('template-url-input') as HTMLInputElement;
    const templateUrl = templateUrlInput.value.trim();
    
    if (!isValidAutomergeUrl(templateUrl)) {
        alert('Please enter a valid template URL');
        return;
    }

    try {
        const templateHandle = await repo.find<SessionTemplate>(templateUrl);
        await templateHandle.whenReady();
        
        // Add to main document
        mainDocHandle!.change((d: GymLog) => {
            if (!d.sessionTemplates) {
                d.sessionTemplates = [];
            }
            if (!d.sessionTemplates.includes(templateUrl)) {
                d.sessionTemplates.push(templateUrl);
            }
        });

        renderTemplateList();
        templateUrlInput.value = '';
    } catch (error) {
        alert('Could not load template. Please check the URL.');
    }
}

async function startSessionFromTemplate(templateUrl: AutomergeUrl): Promise<void> {
    try {
        currentTemplateHandle = await repo.find<SessionTemplate>(templateUrl);
        await currentTemplateHandle.whenReady();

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
            startedAt: now
        });
        
        registerSession(sessionHandle);
        hideTemplateSelector();
    } catch (error) {
        alert('Could not start session from template');
        console.error(error);
    }
}

function renderTemplateBuilder(): void {
    const exercisesBuilder = document.getElementById('template-exercises-builder');
    if (exercisesBuilder) {
        exercisesBuilder.innerHTML = '';
    }
}

function copyTemplateUrl(templateUrl: string): void {
    navigator.clipboard.writeText(templateUrl).then(() => {
        alert('Template URL copied to clipboard!');
    }).catch((_err: unknown) => {
        prompt('Copy this template URL:', templateUrl);
    });
}

// Template-based session rendering and logging
async function renderTemplateBasedSession(sessionDoc: Session): Promise<void> {
    if (!currentTemplateHandle) return;
    
    const templateDoc = await currentTemplateHandle.doc();
    const mainDoc = await mainDocHandle!.doc();

    // Update session info
    const sessionDateElement = document.getElementById('template-session-date');
    const participantsElement = document.getElementById('template-participants');
    const templateNameElement = document.getElementById('current-template-name');

    if (sessionDateElement) {
        sessionDateElement.textContent = new Date(sessionDoc.startedAt).toLocaleString();
    }
    if (participantsElement) {
        participantsElement.textContent = Object.values(sessionDoc.participants)
            .map(info => info.leftAt === null ? info.displayName : `${info.displayName} (left)`)
            .join(', ');
    }
    if (templateNameElement) {
        templateNameElement.textContent = templateDoc.name;
    }

    // Render template exercises in checkbox style
    const container = document.getElementById('template-exercises-container')!;
    container.innerHTML = '';

    Object.entries(templateDoc.exercises).forEach(([exerciseName, exerciseTemplate]) => {
        const exerciseDiv = document.createElement('div');
        exerciseDiv.className = 'template-exercise-container';
        exerciseDiv.style.cssText = 'margin: 20px 0; padding: 15px; border: 2px solid #ddd; border-radius: 8px; background: #f9f9f9;';

        let html = `<h3>${exerciseName}</h3>`;

        // Get completed sets for this exercise
        const completedSets = sessionDoc.exercises[exerciseName]?.sets || [];

        exerciseTemplate.sets.forEach((setTemplate, setIndex) => {
            const setId = `${exerciseName}-set-${setIndex}`;
            const isCompleted = setIndex < completedSets.length;
            
            html += `
                <div class="template-set" style="margin: 10px 0; padding: 15px; border: 1px solid ${isCompleted ? '#28a745' : '#ccc'}; border-radius: 5px; background: ${isCompleted ? '#d4edda' : 'white'};">
                    <div style="display: flex; align-items: center; gap: 15px; margin-bottom: 10px;">
                        <input type="checkbox" id="checkbox-${setId}" ${isCompleted ? 'checked disabled' : ''} 
                               onchange="handleTemplateSetCheckbox('${setId}', this.checked)" 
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
                                    ${Object.entries(sessionDoc.participants).filter(([_, info]) => info.leftAt === null)
                                        .map(([userId, info]) => `<option value="${userId}" ${userId === mainDoc.userId ? 'selected' : ''}>${info.displayName}</option>`)
                                        .join('')}
                                </select>
                            </div>
                        </div>
                    ` : `
                        <div style="margin-left: 30px; color: #6c757d; font-style: italic;">
                            Completed: ${formatCompletedSet(completedSets[setIndex])}
                            by ${sessionDoc.participants[completedSets[setIndex].performedBy]?.displayName}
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

function formatTemplateSetInfo(setTemplate: SetTemplate): string {
    const parts: string[] = [];
    if (setTemplate.weight) parts.push(`${setTemplate.weight}kg`);
    if (setTemplate.reps) parts.push(`${setTemplate.reps} reps`);
    if (setTemplate.duration_seconds) {
        const minutes = Math.floor(setTemplate.duration_seconds / 60);
        const seconds = setTemplate.duration_seconds % 60;
        if (minutes > 0) {
            parts.push(`${minutes}m ${seconds}s`);
        } else {
            parts.push(`${seconds}s`);
        }
    }
    return parts.join(' × ');
}

function formatCompletedSet(completedSet: ExerciseSet): string {
    const parts: string[] = [];
    if (completedSet.weight_kg) parts.push(`${completedSet.weight_kg.toFixed(1)}kg`);
    if (completedSet.reps) parts.push(`${completedSet.reps} reps`);
    if (completedSet.duration_seconds) {
        const seconds = completedSet.duration_seconds;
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

async function handleTemplateSetCheckbox(setId: string, isChecked: boolean): Promise<void> {
    if (!isChecked) return; // Only handle checking, not unchecking
    
    const [exerciseName, , setIndexStr] = setId.split('-');
    const setIndex = parseInt(setIndexStr);
    
    // Get values from inputs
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

// Make functions globally available for onclick handlers
window.loadExistingDocument = loadExistingDocument;
window.createNewDocument = createNewDocument;
window.showLoginScreen = showLoginScreen;
window.startNewSession = startNewSession;
window.joinSessionBtnHandler = joinSessionBtnHandler;
window.logSet = logSet;
window.showDebugInfo = showDebugInfo;
window.clearData = clearData;
window.completeSession = completeSession;
window.copySessionUrl = copySessionUrl;
window.copyMainDocumentUrl = copyMainDocumentUrl;
window.showTemplateSelector = showTemplateSelector;
window.hideTemplateSelector = hideTemplateSelector;
window.showTemplateCreator = showTemplateCreator;
window.hideTemplateCreator = hideTemplateCreator;
window.addExerciseToTemplate = addExerciseToTemplate;
window.saveTemplate = saveTemplate;
window.loadTemplateFromUrl = loadTemplateFromUrl;
window.startSessionFromTemplate = startSessionFromTemplate;
window.handleTemplateSetCheckbox = handleTemplateSetCheckbox;
window.addSetToTemplateExercise = addSetToTemplateExercise;
window.copyTemplateUrl = copyTemplateUrl;

