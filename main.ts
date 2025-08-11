import * as Automerge from "@automerge/automerge";
import { Repo, DocHandle } from "@automerge/automerge-repo";

// Type definitions for our documents
interface ExerciseSet {
    timestamp: string;
    logged_by: string;
    weight?: number;
    reps?: number;
    duration_seconds?: number;
    notes?: string;
}

interface Exercise {
    sets: ExerciseSet[];
}

interface SessionDocument {
    sessionId: string;
    date: string;
    participants: string[];
    exercises: Record<string, Exercise>;
    status: 'active' | 'completed';
}

interface CompletedSession extends SessionDocument {
    completedAt: string;
}

interface MainDocument {
    exercises: Record<string, {}>;
    completedSessions: Record<string, CompletedSession>;
}

// Extend Window interface for global variables
declare global {
    interface Window {
        Automerge: typeof Automerge;
        repo: Repo;
        syncChannel: BroadcastChannel;
        setUsername: () => void;
        startNewSession: () => void;
        addExercise: () => void;
        logSet: () => void;
        showDebugInfo: () => void;
        clearData: () => void;
        changeUsername: () => void;
        resumeLastSession: () => void;
        completeSession: () => void;
        getSessionShareUrl: () => string | null;
        copySessionUrl: () => void;
    }
}

// Create repo instance
const repo = new Repo({
    // No network adapter for now - just local
});

// Make Automerge and repo available globally for the rest of the script
window.Automerge = Automerge;
window.repo = repo;

// Create BroadcastChannel for cross-tab sync
const channel = new BroadcastChannel('gymtracker-sync');
window.syncChannel = channel;

// Global state (using 'any' for easier learning - you can make these more type-safe later)
let mainDocHandle: any = null;
let currentSessionHandle: any = null;
let currentSessionId: string | null = null;
let currentUser: string | null = null;
const MAIN_DOC_URL_KEY = 'gymtracker-main-doc-url';
const CURRENT_SESSION_URL_KEY = 'gymtracker-current-session-url';

// Wait for Automerge to be ready before initializing the app
initializeApp();

async function initializeApp() {
    try {
        // Load or create main document
        await loadOrCreateMainDocument();
        
        // Load current session if exists
        await loadCurrentSession();
        
        // Load username
        currentUser = localStorage.getItem('gymtracker-username');
        
        // Show user setup if no username stored
        if (!currentUser) {
            document.getElementById('loading-screen').style.display = 'none';
            document.getElementById('user-setup').style.display = 'block';
        } else {
            showMainApp();
        }
    } catch (error) {
        console.error('Failed to initialize app:', error);
        document.getElementById('loading-screen').innerHTML = '<h2>Error loading app</h2><p>' + error.message + '</p>';
    }
}

async function loadOrCreateMainDocument() {
    // Check for existing main document URL
    const existingUrl = localStorage.getItem(MAIN_DOC_URL_KEY);
    
    if (existingUrl) {
        // Load existing document
        mainDocHandle = repo.find(existingUrl as any);
        await mainDocHandle.doc(); // Wait for document to load
        console.log('Loaded existing main document:', existingUrl);
    } else {
        // Create new main document
        mainDocHandle = repo.create({
            exercises: {},
            completedSessions: {}
        });
        localStorage.setItem(MAIN_DOC_URL_KEY, mainDocHandle.url);
        console.log('Created new main document:', mainDocHandle.url);
    }
    
    // Listen for changes
    mainDocHandle.on('change', ({ doc }) => {
        console.log('Main document changed, re-rendering');
        render();
    });
}

async function loadCurrentSession() {
    const sessionUrl = localStorage.getItem(CURRENT_SESSION_URL_KEY);
    if (sessionUrl) {
        try {
            currentSessionHandle = repo.find(sessionUrl as any);
            const doc = await currentSessionHandle.doc();
            currentSessionId = doc.sessionId;
            
            // Listen for changes
            currentSessionHandle.on('change', ({ doc }) => {
                console.log('Session document changed, re-rendering');
                render();
            });
            
            console.log('Loaded current session:', currentSessionId);
        } catch (error) {
            console.warn('Failed to load session:', error);
            localStorage.removeItem(CURRENT_SESSION_URL_KEY);
            currentSessionHandle = null;
            currentSessionId = null;
        }
    }
}

function setUsername(): void {
    const usernameInput = document.getElementById('username-input') as HTMLInputElement;
    const username = usernameInput.value.trim();
    if (!username) return;
    
    currentUser = username;
    localStorage.setItem('gymtracker-username', username);
    
    const userSetup = document.getElementById('user-setup') as HTMLElement;
    userSetup.style.display = 'none';
    showMainApp();
}

function showMainApp(): void {
    const loadingScreen = document.getElementById('loading-screen') as HTMLElement;
    const appContent = document.getElementById('app-content') as HTMLElement;
    loadingScreen.style.display = 'none';
    appContent.style.display = 'block';
    render();
}

function changeUsername(): void {
    const newUsername = prompt('Enter new username:', currentUser || '');
    if (newUsername && newUsername.trim()) {
        currentUser = newUsername.trim();
        localStorage.setItem('gymtracker-username', currentUser);
        render();
    }
}

async function updateSessionInfo() {
    if (currentSessionHandle && currentSessionId) {
        const sessionDoc = await currentSessionHandle.doc();
        document.getElementById('session-date').textContent = 
            new Date(sessionDoc.date).toLocaleString();
        document.getElementById('participants').textContent = 
            sessionDoc.participants.join(', ');
    } else {
        document.getElementById('session-date').textContent = '-';
        document.getElementById('participants').textContent = '-';
    }
}

async function updateButtons() {
    const resumeBtn = document.getElementById('resume-session-btn');
    const completeBtn = document.getElementById('complete-session-btn');
    const copyUrlBtn = document.getElementById('copy-session-url');
    
    if (currentSessionHandle && currentSessionId) {
        // Active session - show complete and copy URL buttons
        resumeBtn.style.display = 'none';
        completeBtn.style.display = 'inline-block';
        copyUrlBtn.style.display = 'inline-block';
    } else {
        // No active session - potentially show resume button
        completeBtn.style.display = 'none';
        copyUrlBtn.style.display = 'none';
        
        const lastSession = await getLastCompletedSession();
        if (lastSession) {
            resumeBtn.style.display = 'inline-block';
            resumeBtn.textContent = `View Last Session (${new Date((lastSession as any).date).toLocaleDateString()})`;
        } else {
            resumeBtn.style.display = 'none';
        }
    }
}

async function getLastCompletedSession() {
    const mainDoc = await mainDocHandle.doc();
    if (!mainDoc.completedSessions) return null;
    
    let lastSession = null;
    let lastDate = null;
    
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

async function completeSession() {
    if (!currentSessionHandle || !currentSessionId) return;
    
    // Get current session data
    const sessionDoc = await currentSessionHandle.doc();
    
    // Copy session data to main document
    mainDocHandle.change(d => {
        d.completedSessions[currentSessionId] = {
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

function getSessionShareUrl() {
    if (!currentSessionHandle) return null;
    
    // Return the Automerge document URL - this is what enables sharing!
    const baseUrl = window.location.origin + window.location.pathname;
    return `${baseUrl}?session=${encodeURIComponent(currentSessionHandle.url)}`;
}

function copySessionUrl() {
    const url = getSessionShareUrl();
    if (url) {
        navigator.clipboard.writeText(url).then(() => {
            alert('Session URL copied to clipboard! Share this with your gym buddy.');
        }).catch(err => {
            // Fallback for browsers that don't support clipboard API
            prompt('Copy this URL to share the session:', url);
        });
    }
}

function generateId() {
    return Math.random().toString(36).substr(2, 9);
}

function startNewSession() {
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
    currentSessionHandle.on('change', ({ doc }) => {
        console.log('Session document changed, re-rendering');
        render();
    });
    
    render();
    console.log('Started new session:', sessionId);
}

function addExercise(): void {
    const exerciseInput = document.getElementById('exercise-name') as HTMLInputElement;
    const name = exerciseInput.value.trim();
    if (!name) return;
    
    // Add to global exercises list in main document
    mainDocHandle!.change(d => {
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
    currentSessionHandle.change(d => {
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

async function render() {
    if (!mainDocHandle) return;
    
    // Update user info
    document.getElementById('current-user').textContent = currentUser || 'Not set';
    
    // Update document info - show session URL if active session
    if (currentSessionHandle && currentSessionId) {
        document.getElementById('doc-url').textContent = `Session: ${currentSessionId}`;
    } else {
        document.getElementById('doc-url').textContent = `Main document loaded`;
    }
    
    // Update session info and buttons
    await updateSessionInfo();
    await updateButtons();
    
    // Update exercise select dropdown from global exercises
    const exerciseSelect = document.getElementById('set-exercise');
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
    
    // Render exercises and sets
    const container = document.getElementById('exercises-container');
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
                        const setInfo = [];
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

function clearData() {
    if (confirm("Clear all data?")) {
        // Create new main document (this will replace the old one)
        mainDocHandle = repo.create({
            exercises: {},
            completedSessions: {}
        });
        localStorage.setItem(MAIN_DOC_URL_KEY, mainDocHandle.url);
        
        // Clear current session
        if (currentSessionHandle) {
            localStorage.removeItem(CURRENT_SESSION_URL_KEY);
        }
        currentSessionHandle = null;
        currentSessionId = null;
        
        // Set up change listener for new main doc
        mainDocHandle.on('change', ({ doc }) => {
            console.log('Main document changed, re-rendering');
            render();
        });
        
        render();
    }
}

// Make functions globally available for onclick handlers
window.setUsername = setUsername;
window.startNewSession = startNewSession;
window.addExercise = addExercise;
window.logSet = logSet;
window.showDebugInfo = showDebugInfo;
window.clearData = clearData;
window.changeUsername = changeUsername;
window.resumeLastSession = resumeLastSession;
window.completeSession = completeSession;
window.getSessionShareUrl = getSessionShareUrl;
window.copySessionUrl = copySessionUrl;

// Initial render
render();