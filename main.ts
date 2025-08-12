import * as Automerge from "@automerge/automerge";
import { DocHandle, AutomergeUrl, isValidAutomergeUrl, Repo } from "@automerge/automerge-repo";
import { WebSocketClientAdapter } from "@automerge/automerge-repo-network-websocket"
import { IndexedDBStorageAdapter } from "@automerge/automerge-repo-storage-indexeddb"

interface ExerciseSet {
    timestamp: string;
    logged_by: string;
    performed_by: string;
    weight?: number;
    reps?: number;
    duration_seconds?: number;
    notes?: string;
}

interface Exercise {
    sets: ExerciseSet[];
}

interface Session {
    participants: Record<string, true>; // Use object as Set
    exercises: Record<string, Exercise>;
    startedAt: string;
    completedAt?: string;
}

interface GymLog {
    owner: string;
    currentSessionUrl?: AutomergeUrl;
    completedSessions: Record<AutomergeUrl, Session>;
    exercises: Record<string, true>; // Use object as Set
    createdAt: string;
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
        joinSession: () => void;
        addExercise: () => void;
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
const CURRENT_SESSION_URL_KEY = 'gymtracker-current-session-url';
const MAIN_DOC_URL_KEY = 'gymtracker-main-doc-url';

let maybeExistingMainDocUrl = localStorage.getItem(MAIN_DOC_URL_KEY);
if (maybeExistingMainDocUrl && isValidAutomergeUrl(maybeExistingMainDocUrl)) {
    loadMainDocument(maybeExistingMainDocUrl)
}

render();

async function loadMainDocument(docId: AutomergeUrl): Promise<void> {
    console.log('Attempting to load main document with ID:', docId);
    mainDocHandle = await repo.find<GymLog>(docId);
    registerMainDocument(mainDocHandle)
    mainDocHandle.whenReady().then(
        async () => {
            console.log('Successfully loaded existing main document:', docId);
            render();
        },
    );
    render();
}

async function createMainDocument(username: string): Promise<void> {
    console.log('Creating new main document');
    mainDocHandle = repo.create<GymLog>({
        exercises: {},
        completedSessions: {},
        owner: username,
        createdAt: new Date().toISOString()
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
    sessionHandle = repo.create<Session>({
        participants: { [doc.owner]: true },
        exercises: {},
        startedAt: new Date().toISOString()
    });
    registerSession(sessionHandle);
}

async function joinSession(): Promise<void> {
    const joinSessionUrlInputElement = document.getElementById('join-session-url-input') as HTMLInputElement;
    const joinSessionUrlInput = joinSessionUrlInputElement.value.trim();
    if (!isValidAutomergeUrl(joinSessionUrlInput)) {
        alert('Please enter a session URL with shape: `automerge:<uuid>)');
        return;
    }

    const doc: GymLog = await mainDocHandle!.doc();

    sessionHandle = await repo.find<Session>(joinSessionUrlInput);
    sessionHandle.change((d: Session) => {
        d.participants[doc.owner] = true;
        // TODO how to deal with name collisions?
    })
    registerSession(sessionHandle)
}

function registerSession(sessionHandle: DocHandle<Session>): void {
    localStorage.setItem(CURRENT_SESSION_URL_KEY, sessionHandle.url);
    sessionHandle.on('change', (_change: { doc: Session }) => {
        console.log('Session document changed, re-rendering');
        // TODO ensure that new exercise is present in mainDoc exercises
        render();
    });

    mainDocHandle!.change((d: GymLog) => {
        d.currentSessionUrl = sessionHandle.url
    });

    console.log('Started new session:', sessionHandle.url);
}


async function completeSession(): Promise<void> {
    if (!sessionHandle || !mainDocHandle) return;

    // Store in variable, because null check expires during await
    const sessionUrl: AutomergeUrl = sessionHandle.url;
    const mainDoc: GymLog = await mainDocHandle.doc();
    const sessionDoc: Session = await sessionHandle.doc();

    mainDocHandle.change((d: GymLog) => {
        d.completedSessions[sessionUrl] = {
            participants: sessionDoc.participants,
            exercises: sessionDoc.exercises, // I'm pretty sure no deep copying is neede, because docs are references to immutable values
            startedAt: sessionDoc.startedAt,
            completedAt: new Date().toISOString()
        };
    });

    if (Object.keys(sessionDoc.participants).length === 1) {
        sessionHandle.delete();
    } else {
        sessionHandle.change((d: Session) => {
            delete d.participants[mainDoc.owner];
        })
    }

    localStorage.removeItem(CURRENT_SESSION_URL_KEY);
    sessionHandle = null;

    console.log('Session completed and archived');
}

function addExercise(): void {
    const exerciseInput = document.getElementById('exercise-name') as HTMLInputElement;
    if (!exerciseInput || !mainDocHandle) return;

    const name = exerciseInput.value.trim();
    if (!name) return;

    mainDocHandle.change((d: GymLog) => {
        if (!d.exercises[name]) {
            d.exercises[name] = true;
        }
    });

    exerciseInput.value = '';
}

async function logSet(): Promise<void> {
    const exerciseSelect = document.getElementById('set-exercise') as HTMLSelectElement;
    const exerciseName = exerciseSelect.value;
    if (!exerciseName) return;

    const weightInput = document.getElementById('set-weight') as HTMLInputElement;
    const repsInput = document.getElementById('set-reps') as HTMLInputElement;
    const durationInput = document.getElementById('set-duration') as HTMLInputElement;
    const notesInput = document.getElementById('set-notes') as HTMLInputElement;
    const performedBySelect = document.getElementById('set-performed-by') as HTMLSelectElement;

    const weight = parseFloat(weightInput.value) || undefined;
    const reps = parseInt(repsInput.value) || undefined;
    const duration = parseInt(durationInput.value) || undefined;
    const notes = notesInput.value.trim() || undefined;
    const performedBy = performedBySelect.value;

    if (!weight && !reps && !duration) {
        alert("Enter at least weight, reps, or duration!");
        return;
    }

    const doc: GymLog = await mainDocHandle!.doc();

    const setData: ExerciseSet = {
        timestamp: new Date().toISOString(),
        logged_by: doc.owner,
        performed_by: performedBy || doc.owner
    };

    if (weight) setData.weight = weight;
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

    document.getElementById('current-user')!.textContent = doc.owner;;
    (document.getElementById('main-document-url') as HTMLInputElement).value = mainDocHandle.url;


    // Update exercise select dropdown from global exercises
    const exerciseSelect = document.getElementById('set-exercise') as HTMLSelectElement | null;
    if (exerciseSelect) {
        exerciseSelect.innerHTML = '<option value="">Select exercise...</option>';

        // Get global exercises and sort alphabetically
        if (doc.exercises) {
            const exerciseNames = Object.keys(doc.exercises).sort();
            exerciseNames.forEach(exerciseName => {
                const option = document.createElement('option');
                option.value = exerciseName;
                option.textContent = exerciseName;
                exerciseSelect.appendChild(option);
            });
        }
    }

    const sessionDateElement = document.getElementById('session-date');
    const participantsElement = document.getElementById('participants');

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

    if (sessionDateElement) {
        sessionDateElement.textContent = new Date(sessionDoc.startedAt).toLocaleString();
    }
    if (participantsElement) {
        participantsElement.textContent = Object.keys(sessionDoc.participants).join(', ');
    }

    // Update "Performed By" dropdown with session participants
    const performedBySelect = document.getElementById('set-performed-by') as HTMLSelectElement;
    if (performedBySelect) {
        performedBySelect.innerHTML = '<option value="">Select participant...</option>';

        // Add all session participants as options
        Object.keys(sessionDoc.participants).forEach((participant: string) => {
            const option = document.createElement('option');
            option.value = participant;
            option.textContent = participant;
            // Set current user as default selection
            if (participant === doc.owner) {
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

            if ((exerciseData as any).sets && (exerciseData as any).sets.length > 0) {
                (exerciseData as any).sets.forEach((set: any, index: number) => {
                    const setInfo: string[] = [];
                    if (set.weight) setInfo.push(`${set.weight}lbs`);
                    if (set.reps) setInfo.push(`${set.reps} reps`);
                    if (set.duration_seconds) setInfo.push(`${set.duration_seconds}s`);

                    // Show performed_by if different from logged_by
                    const performedInfo = set.performed_by && set.performed_by !== set.logged_by
                        ? ` (logged by ${set.logged_by}) `
                        : '';

                    html += `
                                <div class="set">
                                    <span>Set ${index + 1}: ${setInfo.join(' × ')}${performedInfo}</span>
                                    <span>${set.performed_by} @ ${new Date(set.timestamp).toLocaleTimeString()}</span>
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
        if (sessionHandle) {
            localStorage.removeItem(CURRENT_SESSION_URL_KEY);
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
window.joinSession = joinSession;
window.addExercise = addExercise;
window.logSet = logSet;
window.showDebugInfo = showDebugInfo;
window.clearData = clearData;
window.completeSession = completeSession;
window.copySessionUrl = copySessionUrl;
window.copyMainDocumentUrl = copyMainDocumentUrl;

