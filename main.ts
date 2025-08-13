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
    }
}

const repo = new Repo({
    network: [new WebSocketClientAdapter("wss://sync.automerge.org")],
    storage: new IndexedDBStorageAdapter(),
});

let mainDocHandle: DocHandle<GymLog> | null = null;
let sessionHandle: DocHandle<Session> | null = null;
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
        let sessionSetupElement = document.getElementById('session-setup-div');
        if (sessionSetupElement) sessionSetupElement.style.display = 'inline-block';
        return;
    }

    const sessionDoc: Session = await sessionHandle.doc();
    let activeSessionElement = document.getElementById('active-session-div');
    if (activeSessionElement) activeSessionElement.style.display = 'inline-block';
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
        render();
    }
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

