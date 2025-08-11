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
        loginUser: () => Promise<void>;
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
let currentSessionHandle: any = null;
let currentSessionId: string | null = null;
let currentUser: string | null = null;
let mainDocId: string | null = null; // The deterministic main document ID
const CURRENT_SESSION_URL_KEY = 'gymtracker-current-session-url';


// Load any existing session in background (independent of main doc)
loadCurrentSession().catch(err => console.warn('Failed to load session:', err));

// Show login screen immediately
showLoginScreen();

// Helper function to generate deterministic main document ID
async function generateMainDocId(username: string, passphrase: string): Promise<string> {
    // Simple deterministic hash using built-in string hashing
    let hash = 0;
    const input = username + passphrase;

    // Use Web Crypto API to generate SHA-256 hash
    const encoder = new TextEncoder();
    const data = encoder.encode(username + passphrase);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    const hashHex = hashArray.map(b => b.toString(16).padStart(2, '0')).join('');

    const shortHash = hashHex.substring(0, 16);
    return `${username.toLowerCase().replace(/[^a-z0-9]/g, '')}-${shortHash}`;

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
    render(); // Initial render of the app
}

async function loadMainDocument(docId: AutomergeUrl): Promise<void> {
        console.log('Attempting to load main document with ID:', docId);
        mainDocHandle = repo.find(docId);

        // Wait for the document handle to be ready (no timeout - let it wait as long as needed)
        console.log('Waiting for main document to be ready...');
        await mainDocHandle.whenReady().then(
            Success -> 

            Error ->         
            
                console.error('Failed to load main document:', error);

                // Only create a new document if the error suggests we should
                const errorMessage = error instanceof Error ? error.message : 'Unknown error';
                if (errorMessage.includes('unavailable')) {
                    // Document exists but is unavailable - show waiting UI
                    console.log('Main document unavailable - will keep trying in background');
                    throw error; // Re-throw to show error state to user
                } else {
                    console.log('Creating new main document due to load error');

                    // Fall back to creating a new document
                    mainDocHandle = repo.create({
                        exercises: {},
                        completedSessions: {},
                        owner: currentUser,
                        created: new Date().toISOString()
                    });
                    console.log('Created new main document:', mainDocHandle.url);
                }
            }
        );

        // Check the handle state after it's ready
        console.log('Main document handle state after whenReady():', (mainDocHandle as any).state);

        // Now try to access the document
        const doc = await mainDocHandle.doc();

        if (doc) {
            console.log('Successfully loaded existing main document:', docId);
        } else {
            // Document handle is ready but document is null - this might mean UNAVAILABLE
            console.warn('Document handle ready but document is null');
            if ((mainDocHandle as any).state === 'UNAVAILABLE') {
                console.warn('Document is UNAVAILABLE - no local copy and no peers have it');
                // Don't create new document automatically - show waiting UI
                throw new Error('Main document is unavailable (no local copy, no peers)');
            } else {
                // Document is null but not UNAVAILABLE - create new one
                console.log('Document is null, creating new main document with ID:', docId);
                mainDocHandle = repo.create({
                    exercises: {},
                    completedSessions: {},
                    owner: currentUser,
                    created: new Date().toISOString()
                });
                console.log('Created new main document:', mainDocHandle.url);
            }
        }


    // Listen for changes (only set up once we have a valid handle)
    mainDocHandle.on('change', (_change: { doc: any }) => {
        console.log('Main document changed, re-rendering');
        render();
    });

    // Also listen for state changes in case document becomes available later
    if (mainDocHandle.on) {
        mainDocHandle.on('state-change', (newState: string) => {
            console.log('Main document state changed to:', newState);
            if (newState === 'READY') {
                console.log('Main document became ready! Re-rendering app...');
                showLoggedInApp(); // Show the app now that document is ready
            }
        });
    }
}

async function loadCurrentSession(): Promise<void> {
    const sessionUrl = localStorage.getItem(CURRENT_SESSION_URL_KEY);
    if (sessionUrl && isValidAutomergeUrl(sessionUrl)) {
        try {
            console.log('Attempting to load existing session:', sessionUrl);
            currentSessionHandle = repo.find(sessionUrl);

            // Wait for the document handle to be ready (no timeout)
            console.log('Waiting for session document to be ready...');
            await currentSessionHandle.whenReady();

            // Check the handle state after it's ready
            console.log('Session handle state after whenReady():', (currentSessionHandle as any).state);

            // Now try to access the document
            const doc = await currentSessionHandle.doc();

            if (doc && doc.sessionId) {
                currentSessionId = doc.sessionId;

                // Listen for changes
                currentSessionHandle.on('change', (_change: { doc: any }) => {
                    console.log('Session document changed, re-rendering');
                    render();
                });

                console.log('Successfully loaded current session:', currentSessionId);
            } else {
                // Handle UNAVAILABLE sessions more gracefully
                if ((currentSessionHandle as any).state === 'UNAVAILABLE') {
                    console.warn('Session document is UNAVAILABLE - no local copy and no peers have it');
                    // For sessions, it's probably OK to clear unavailable ones
                    // since sessions are more ephemeral than main documents
                    throw new Error('Session unavailable');
                } else {
                    throw new Error('Session document is invalid or missing sessionId');
                }
            }
        } catch (error: unknown) {
            console.warn('Failed to load session:', error);
            console.log('Clearing invalid session from storage');
            localStorage.removeItem(CURRENT_SESSION_URL_KEY);
            currentSessionHandle = null;
            currentSessionId = null;
        }
    }
}

async function loginUser(): Promise<void> {
    const usernameInput = document.getElementById('username-input') as HTMLInputElement;
    const passphraseInput = document.getElementById('passphrase-input') as HTMLInputElement;

    if (!usernameInput || !passphraseInput) {
        alert('Please enter both username and passphrase');
        return;
    }

    const username = usernameInput.value.trim();
    const passphrase = passphraseInput.value.trim();

    if (!username || !passphrase) {
        alert('Please enter both username and passphrase');
        return;
    }
    currentUser = username;

    // Show loading state
    showLoadingScreen('Generating your secure document ID...');

    // Generate deterministic main document ID
    mainDocId = await generateMainDocId(username, passphrase);

    // TODO string to AutomergeURL

    loadMainDocument(mainDocId).then(
        () => {
            // Success - show the app
            showLoggedInApp();
        }
    ).catch(
        (error: unknown) => {
            console.error('Login failed:', error);
            // TODO Return to login
        }
    );
}

// TODO create user as separate UI action!

async function updateSessionInfo(): Promise<void> {
    const sessionDateElement = document.getElementById('session-date');
    const participantsElement = document.getElementById('participants');

    if (currentSessionHandle && currentSessionId) {
        const sessionDoc = await currentSessionHandle.doc();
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

    if (currentSessionHandle && currentSessionId) {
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
    if (currentSessionHandle && currentSessionId) {
        render();
        console.log('Already have active session:', currentSessionId);
    }
}

async function completeSession(): Promise<void> {
    if (!currentSessionHandle || !currentSessionId || !mainDocHandle) return;

    // Get current session data
    const sessionDoc = await currentSessionHandle.doc();

    // Copy session data to main document
    mainDocHandle.change((d: any) => {
        d.completedSessions[currentSessionId!] = {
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
    currentSessionHandle = null;
    currentSessionId = null;

    render();
    console.log('Session completed and archived');
}

function getSessionShareUrl(): string | null {
    if (!currentSessionHandle) return null;

    // Return the Automerge document URL - this is what enables sharing!
    const baseUrl = window.location.origin + window.location.pathname;
    return `${baseUrl}?session=${encodeURIComponent(currentSessionHandle.url)}`;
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
    currentSessionHandle = repo.create({
        sessionId: sessionId,
        date: new Date().toISOString(),
        participants: [currentUser],
        exercises: {},
        status: 'active'
    });

    currentSessionId = sessionId;

    // Store session URL
    localStorage.setItem(CURRENT_SESSION_URL_KEY, currentSessionHandle.url);

    // Listen for changes
    currentSessionHandle.on('change', (_change: { doc: any }) => {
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
    if (!currentSessionHandle) {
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
    currentSessionHandle.change((d: any) => {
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

    // Update document info - show session URL if active session
    const docUrlElement = document.getElementById('doc-url');
    if (docUrlElement) {
        if (currentSessionHandle && currentSessionId) {
            docUrlElement.textContent = `Session: ${currentSessionId}`;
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

        if (currentSessionHandle) {
            const sessionDoc = await currentSessionHandle.doc();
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

    if (currentSessionHandle) {
        debugInfo.currentSession = await currentSessionHandle.doc();
        debugInfo.currentSessionUrl = currentSessionHandle.url;
    }

    debugInfo.currentSessionId = currentSessionId;

    if (Object.keys(debugInfo).length === 0) {
        const debugOutput = document.getElementById('debug-output') as HTMLElement;
        debugOutput.textContent = 'No documents loaded';
        return;
    }

    const debugOutput = document.getElementById('debug-output') as HTMLElement;
    debugOutput.textContent = JSON.stringify(debugInfo, null, 2);
}

function clearData(): void {
    if (confirm("This will log you out and clear all local data. Are you sure?")) {
        // Clear current session
        if (currentSessionHandle) {
            localStorage.removeItem(CURRENT_SESSION_URL_KEY);
        }
        currentSessionHandle = null;
        currentSessionId = null;
        mainDocHandle = null;
        currentUser = null;
        mainDocId = null;

        // Go back to login screen
        showLoginScreen();
    }
}

// Make functions globally available for onclick handlers
window.loginUser = loginUser;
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

