import * as Automerge from "@automerge/automerge";
import { AutomergeUrl, isValidAutomergeUrl, Repo } from "@automerge/automerge-repo";
import { WebSocketClientAdapter } from "@automerge/automerge-repo-network-websocket"
import { IndexedDBStorageAdapter } from "@automerge/automerge-repo-storage-indexeddb"

// Type definitions for our documents (kept for documentation - using 'any' with automerge for simplicity)
export interface ExerciseSet {
    timestamp: string;
    logged_by: string;
    weight?: number;
    reps?: number;
    duration_seconds?: number;
    notes?: string;
}

export interface Exercise {
    sets: ExerciseSet[];
}

export interface SessionDocument {
    sessionId: string;
    date: string;
    participants: string[];
    exercises: Record<string, Exercise>;
    status: 'active' | 'completed';
}


// MainDocument interface removed as we're using 'any' for automerge documents

// Extend Window interface for global variables
declare global {
    interface Window {
        Automerge: typeof Automerge;
        repo: Repo;
        syncChannel: BroadcastChannel;
        loadExistingDocument: () => Promise<void>;
        createNewDocument: () => Promise<void>;
        showLoginScreen: () => void;
        startNewSession: () => void;
        addExercise: () => void;
        logSet: () => void;
        showDebugInfo: () => void;
        clearData: () => void;
        resumeLastSession: () => void;
        completeSession: () => void;
        getSessionShareUrl: () => string | null;
        copySessionUrl: () => void;
        copyMainDocumentUrl: () => void;
    }
}

// Create repo instance
const repo = new Repo({
    // No network adapter for now - just local
    network: [new WebSocketClientAdapter("wss://sync.automerge.org")],
    storage: new IndexedDBStorageAdapter(),
});

// Make Automerge and repo available globally for the rest of the script
window.Automerge = Automerge;
window.repo = repo;

// Create BroadcastChannel for cross-tab sync
const channel = new BroadcastChannel('gymtracker-sync');
window.syncChannel = channel;

// Global state - UI-driven state machine
let mainDocHandle: any = null;
let sessionHandle: any = null;
let currentUser: string | null = null;
const CURRENT_SESSION_URL_KEY = 'gymtracker-current-session-url';

// Show login screen immediately
showLoginScreen();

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
    render(); // Initial render of the app
}

async function loadMainDocument(docId: AutomergeUrl): Promise<void> {
    console.log('Attempting to load main document with ID:', docId);
    mainDocHandle = repo.find(docId);
    mainDocHandle.whenReady().then(
        async () => {
            console.log('Successfully loaded existing main document:', docId);
            mainDocHandle.on('change', (_change: { doc: any }) => {
                console.log('Main document changed, re-rendering');
                render();
            });
        },
    );
}

async function createMainDocument(): Promise<void> {
    console.log('Creating new main document');
    mainDocHandle = repo.create({
        exercises: {},
        completedSessions: {},
        owner: currentUser,
        created: new Date().toISOString()
    });
    console.log('Created new main document:', mainDocHandle.url);
    mainDocHandle.on('change', (_change: { doc: any }) => {
        console.log('Main document changed, re-rendering');
        render();
    });
}

async function loadSession(docId: AutomergeUrl): Promise<void> {
    if (!isValidAutomergeUrl(docId)) {
        alert("SessionId is invalid: ")
        return;
    }

    console.log('Attempting to load existing session:', docId);
    sessionHandle = repo.find(docId);

    // Wait for the document handle to be ready (no timeout)
    console.log('Waiting for session document to be ready...');
    sessionHandle.whenReady().then(
        () => {
            console.log('Successfully loaded current session:', sessionHandle.url);
            // Listen for changes
            sessionHandle.on('change', (_change: { doc: any }) => {
                console.log('Session document changed, re-rendering');
                render();
            });
        }
    )
}

async function loadExistingDocument(): Promise<void> {
    const mainDocUrlInputElement = document.getElementById('existing-automerge-url-input') as HTMLInputElement;
    const mainDocUrlInput = mainDocUrlInputElement.value.trim();
    if (!isValidAutomergeUrl(mainDocUrlInput)) {
        alert('Please enter your main document Id with shape: `automerge:<uuid>)');
        return;
    }

    showLoadingScreen()
    loadMainDocument(mainDocUrlInput).then(
        () => {
            showLoggedInApp();
        }
    );
}

async function createNewDocument(): Promise<void> {
    const usernameInput = document.getElementById('new-username-input') as HTMLInputElement;

    if (!usernameInput) {
        alert('Please enter both username and passphrase');
        return;
    }
    currentUser = usernameInput.value.trim();
    createMainDocument().then(
        () => {
            // Success - show the app
            showLoggedInApp();
        }
    );
}

async function updateSessionInfo(): Promise<void> {
    const sessionDateElement = document.getElementById('session-date');
    const participantsElement = document.getElementById('participants');

    if (sessionHandle) {
        const sessionDoc = await sessionHandle.doc();
        if (sessionDateElement) {
            sessionDateElement.textContent = new Date(sessionDoc.date).toLocaleString();
        }
        if (participantsElement) {
            participantsElement.textContent = sessionDoc.participants.join(', ');
        }
    } else {
        if (sessionDateElement) sessionDateElement.textContent = '-';
        if (participantsElement) participantsElement.textContent = '-';
    }
}

async function updateButtons(): Promise<void> {
    const resumeBtn = document.getElementById('resume-session-btn');
    const completeBtn = document.getElementById('complete-session-btn');
    const copyUrlBtn = document.getElementById('copy-session-url');

    if (sessionHandle) {
        // Active session - show complete and copy URL buttons
        if (resumeBtn) resumeBtn.style.display = 'none';
        if (completeBtn) completeBtn.style.display = 'inline-block';
        if (copyUrlBtn) copyUrlBtn.style.display = 'inline-block';
    } else {
        // No active session - potentially show resume button
        if (completeBtn) completeBtn.style.display = 'none';
        if (copyUrlBtn) copyUrlBtn.style.display = 'none';

        const lastSession = await getLastCompletedSession();
        if (lastSession && resumeBtn) {
            resumeBtn.style.display = 'inline-block';
            resumeBtn.textContent = `View Last Session (${new Date((lastSession as any).date).toLocaleDateString()})`;
        } else if (resumeBtn) {
            resumeBtn.style.display = 'none';
        }
    }
}

async function getLastCompletedSession(): Promise<any> {
    if (!mainDocHandle) return null;

    const mainDoc = await mainDocHandle.doc();
    if (!mainDoc.completedSessions) return null;

    let lastSession: any = null;
    let lastDate: Date | null = null;

    Object.entries(mainDoc.completedSessions).forEach(([sessionId, session]) => {
        const sessionDate = new Date((session as any).date);
        if (!lastDate || sessionDate > lastDate) {
            lastDate = sessionDate;
            lastSession = { id: sessionId, ...(session as any) };
        }
    });

    return lastSession;
}

function resumeLastSession() {
    // For now, just show current session info if it exists
    if (sessionHandle) {
        render();
        console.log('Already have active session:', sessionHandle.url);
    }
}

async function completeSession(): Promise<void> {
    if (!sessionHandle || !mainDocHandle) return;

    // Get current session data
    const sessionDoc = await sessionHandle.doc();

    // Copy session data to main document
    mainDocHandle.change((d: any) => {
        d.completedSessions[sessionHandle.url!] = {
            sessionId: sessionDoc.sessionId,
            date: sessionDoc.date,
            participants: [...sessionDoc.participants],
            exercises: JSON.parse(JSON.stringify(sessionDoc.exercises)),
            status: 'completed',
            completedAt: new Date().toISOString()
        };
    });

    // Clean up current session references
    localStorage.removeItem(CURRENT_SESSION_URL_KEY);
    sessionHandle = null;

    render();
    console.log('Session completed and archived');
}

function getSessionShareUrl(): string | null {
    if (!sessionHandle) return null;

    // Return the Automerge document URL - this is what enables sharing!
    const baseUrl = window.location.origin + window.location.pathname;
    return `${baseUrl}?session=${encodeURIComponent(sessionHandle.url)}`;
}

function copySessionUrl(): void {
    const url = getSessionShareUrl();
    if (url) {
        navigator.clipboard.writeText(url).then(() => {
            alert('Session URL copied to clipboard! Share this with your gym buddy.');
        }).catch((_err: unknown) => {
            // Fallback for browsers that don't support clipboard API
            prompt('Copy this URL to share the session:', url);
        });
    }
}

function generateId(): string {
    return Math.random().toString(36).substr(2, 9);
}

function startNewSession(): void {
    if (!currentUser) return;

    // Generate session ID
    const sessionId = generateId();

    // Create new session document
    sessionHandle = repo.create({
        sessionId: sessionId,
        date: new Date().toISOString(),
        participants: [currentUser],
        exercises: {},
        status: 'active'
    });

    // Store session URL
    localStorage.setItem(CURRENT_SESSION_URL_KEY, sessionHandle.url);

    // Listen for changes
    sessionHandle.on('change', (_change: { doc: any }) => {
        console.log('Session document changed, re-rendering');
        render();
    });

    render();
    console.log('Started new session:', sessionId);
}

function addExercise(): void {
    const exerciseInput = document.getElementById('exercise-name') as HTMLInputElement;
    if (!exerciseInput || !mainDocHandle) return;

    const name = exerciseInput.value.trim();
    if (!name) return;

    // Add to global exercises list in main document
    mainDocHandle.change((d: any) => {
        d.exercises[name] = {};
    });

    exerciseInput.value = '';
    // No need to manually save or broadcast - Repo handles it automatically!
}

function logSet(): void {
    if (!sessionHandle) {
        alert("Start a session first!");
        return;
    }

    const exerciseSelect = document.getElementById('set-exercise') as HTMLSelectElement;
    const exerciseName = exerciseSelect.value;
    if (!exerciseName) return;

    const weightInput = document.getElementById('set-weight') as HTMLInputElement;
    const repsInput = document.getElementById('set-reps') as HTMLInputElement;
    const durationInput = document.getElementById('set-duration') as HTMLInputElement;
    const notesInput = document.getElementById('set-notes') as HTMLInputElement;

    const weight = parseFloat(weightInput.value) || undefined;
    const reps = parseInt(repsInput.value) || undefined;
    const duration = parseInt(durationInput.value) || undefined;
    const notes = notesInput.value.trim() || undefined;

    if (!weight && !reps && !duration) {
        alert("Enter at least weight, reps, or duration!");
        return;
    }

    const setData: any = {
        timestamp: new Date().toISOString(),
        logged_by: currentUser!
    };

    if (weight) setData.weight = weight;
    if (reps) setData.reps = reps;
    if (duration) setData.duration_seconds = duration;
    if (notes) setData.notes = notes;

    // Update session document - Repo handles save/sync automatically
    sessionHandle.change((d: any) => {
        if (!d.exercises[exerciseName]) {
            d.exercises[exerciseName] = { sets: [] };
        }
        d.exercises[exerciseName].sets.push(setData);
    });

    // Clear form
    weightInput.value = '';
    repsInput.value = '';
    durationInput.value = '';
    notesInput.value = '';
}

async function render(): Promise<void> {
    if (!mainDocHandle) return;

    // Update user info
    const currentUserElement = document.getElementById('current-user');
    if (currentUserElement) {
        currentUserElement.textContent = currentUser || 'Not set';
    }

    // Update main document URL field
    const mainDocUrlElement = document.getElementById('main-document-url') as HTMLInputElement;
    if (mainDocUrlElement && mainDocHandle) {
        mainDocUrlElement.value = mainDocHandle.url;
    }

    // Update document info - show session URL if active session
    const docUrlElement = document.getElementById('doc-url');
    if (docUrlElement) {
        if (sessionHandle) {
            docUrlElement.textContent = `Session: ${sessionHandle.url}`;
        } else {
            docUrlElement.textContent = `Main document loaded`;
        }
    }

    // Update session info and buttons
    await updateSessionInfo();
    await updateButtons();

    // Update exercise select dropdown from global exercises
    const exerciseSelect = document.getElementById('set-exercise') as HTMLSelectElement | null;
    if (exerciseSelect) {
        exerciseSelect.innerHTML = '<option value="">Select exercise...</option>';

        // Get global exercises and sort alphabetically
        const mainDoc = await mainDocHandle.doc();
        if (mainDoc.exercises) {
            const exerciseNames = Object.keys(mainDoc.exercises).sort();
            exerciseNames.forEach(exerciseName => {
                const option = document.createElement('option');
                option.value = exerciseName;
                option.textContent = exerciseName;
                exerciseSelect.appendChild(option);
            });
        }
    }

    // Render exercises and sets
    const container = document.getElementById('exercises-container');
    if (container) {
        container.innerHTML = '';

        if (sessionHandle) {
            const sessionDoc = await sessionHandle.doc();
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

                            html += `
                                <div class="set">
                                    <span>Set ${index + 1}: ${setInfo.join(' × ')}</span>
                                    <span>${set.logged_by} @ ${new Date(set.timestamp).toLocaleTimeString()}</span>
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
        // Clear current session
        if (sessionHandle) {
            localStorage.removeItem(CURRENT_SESSION_URL_KEY);
        }
        sessionHandle = null;
        mainDocHandle = null;
        currentUser = null;

        // Go back to login screen
        showLoginScreen();
    }
}

// Make functions globally available for onclick handlers
window.loadExistingDocument = loadExistingDocument;
window.createNewDocument = createNewDocument;
window.showLoginScreen = showLoginScreen;
window.startNewSession = startNewSession;
window.addExercise = addExercise;
window.logSet = logSet;
window.showDebugInfo = showDebugInfo;
window.clearData = clearData;
window.resumeLastSession = resumeLastSession;
window.completeSession = completeSession;
window.getSessionShareUrl = getSessionShareUrl;
window.copySessionUrl = copySessionUrl;
window.copyMainDocumentUrl = copyMainDocumentUrl;

