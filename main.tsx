import * as React from 'react';
import Plot from 'react-plotly.js';

import {
  DocHandle,
  Repo,
  AutomergeUrl,
  isValidAutomergeUrl,
  RepoContext,
  useDocument,
  useRepo,
} from '@automerge/react';

import { WebSocketClientAdapter } from '@automerge/automerge-repo-network-websocket';
import { IndexedDBStorageAdapter } from '@automerge/automerge-repo-storage-indexeddb';

import { createRoot } from 'react-dom/client';
import Sortable from 'sortablejs';

const CURRENT_SCHEMA_VERSION = 4;

interface ExerciseSet {
  loggedAt?: string;
  loggedBy?: string;
  performedBy?: string;
  weight_kg?: number;
  weightDisplayUnit?: string; // 'kg' or 'lb'
  reps?: number;
  duration_seconds?: number;
  durationDisplayUnit?: string; // 's', 'm', or 'h'
  distance_m?: number;
  distanceDisplayUnit?: string; // 'km', 'mi', or 'm'
  notes?: string;
}

interface ExerciseDocument {
  name: string;
  aliases: string[];
  notes: string;
  tags: string[];
  createdAt: string;
  createdBy: string;
  lastEditedAt: string;
  lastEditedBy: string;
}

interface Exercise {
  name: string;
  sets: ExerciseSet[];
  notes: string;
}

interface ParticipantInfo {
  displayName: string;
  joinedAt: string;
  leftAt: string | null; // null = still active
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
  activeSessionUrl: AutomergeUrl | null;
  editingDocUrl: AutomergeUrl | null;
  completedSessions: AutomergeUrl[];
  createdAt: string;
  sessionTemplates: AutomergeUrl[];
  exerciseLibrary: Record<string, ExerciseDocument>; // Identify exercises by name
  editingExerciseName: string | null;
}

const repo = new Repo({
  network: [new WebSocketClientAdapter('wss://sync.automerge.org')],
  storage: new IndexedDBStorageAdapter(),
});

const MAIN_DOC_URL_KEY = 'gymtracker-main-doc-url';

type EditorMode = 'session' | 'template';

const EditorModeContext = React.createContext<EditorMode>('session');

function useEditorMode(): EditorMode {
  return React.useContext(EditorModeContext);
}

const reactRoot = createRoot(document.getElementById('react-root')!);
reactRoot.render(<App repo={repo} />);


type AppView = 'main' | 'analysis';

function App({ repo }: { repo: Repo }) {
  const [mainUrl, setMainUrl] = React.useState<AutomergeUrl | null>(null);
  const [appState, setAppState] = React.useState<'loading' | 'setup' | 'ready'>('setup');
  const [view, setView] = React.useState<AppView>('main');

  const handleLogout = () => {
    localStorage.removeItem(MAIN_DOC_URL_KEY);
    setMainUrl(null);
    setAppState('setup');
  };

  // Check for existing document on mount
  React.useEffect(() => {
    const storedUrl = localStorage.getItem(MAIN_DOC_URL_KEY);
    if (storedUrl && isValidAutomergeUrl(storedUrl)) {
      loadExistingDocument_(storedUrl, repo)
        .then((url) => {
          setMainUrl(url);
          setAppState('ready');
        })
        .catch((e) => {
          console.error('Failed to load stored document:', e);
          localStorage.removeItem(MAIN_DOC_URL_KEY);
          setAppState('setup');
        });
    } else {
      setAppState('setup');
    }
  }, [repo]);

  if (appState === 'loading') {
    return <LoadingScreen onLogout={handleLogout} />;
  }

  if (appState === 'setup' || !mainUrl) {
    return (
      <SetupScreen repo={repo}
        onDocumentReady={(url) => {
          setMainUrl(url);
          setAppState('ready');
        }}
      />
    );
  }

  return (
    <RepoContext.Provider value={repo}>
      <div id="main-menu-div" className="column-layout" style={{ display: 'flex' }}>
        <UserInfo mainUrl={mainUrl} onLogout={handleLogout} view={view} setView={setView} />
        {view == 'main' && <AppContent mainUrl={mainUrl} />}
        {view == 'analysis' && <AnalysisView gymLogUrl={mainUrl} />}
        <DebugInfo mainUrl={mainUrl} />
      </div>
    </RepoContext.Provider>
  );
}


function SetupScreen({ repo, onDocumentReady }: {
  repo: Repo,
  onDocumentReady: (url: AutomergeUrl) => void;
}) {
  const [existingUrl, setExistingUrl] = React.useState('');
  const [username, setUsername] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [isLoading, setIsLoading] = React.useState(false);

  const handleLoadExisting = async () => {
    const trimmedUrl = existingUrl.trim();
    if (!isValidAutomergeUrl(trimmedUrl)) {
      setError('Please enter a valid Automerge URL (format: automerge:<uuid>)');
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const loadedUrl = await loadExistingDocument_(trimmedUrl, repo);
      onDocumentReady(loadedUrl);
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Failed to load document.';
      console.error('Failed to load document:', e);
      setError(message);
    } finally {
      setIsLoading(false);
    }
  };

  const handleCreateNew = async () => {
    const trimmedUsername = username.trim();
    if (!trimmedUsername) {
      setError('Please enter a username');
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const mainDocHandle = repo.create<GymLog>({
        schemaVersion: CURRENT_SCHEMA_VERSION,
        completedSessions: [],
        sessionTemplates: [],
        exerciseLibrary: {},
        userId: crypto.randomUUID(),
        displayName: username,
        createdAt: new Date().toISOString(),
        activeSessionUrl: null,
        editingDocUrl: null,
        editingExerciseName: null,
      });
      localStorage.setItem(MAIN_DOC_URL_KEY, mainDocHandle.url);
      console.log('Created new main document:', mainDocHandle.url);

      onDocumentReady(mainDocHandle.url);
    } catch (e) {
      console.error('Failed to create document:', e);
      setError('Failed to create document. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div id="user-setup">
      <div className="add-form">
        {error && (
          <div style={{ color: 'red', marginBottom: '15px', padding: '10px', background: '#fee' }}>
            {error}
          </div>
        )}

        <div style={{ display: 'flex', gap: '20px', marginBottom: '20px' }}>
          {/* Create New Document */}
          <div style={{ flex: 1, border: '2px solid #ddd', borderRadius: '8px', padding: '20px' }}>
            <h3 className="container-header">Create New Document</h3>
            <p style={{ fontSize: '14px', color: '#666', marginBottom: '15px' }}>
              Create a new gym tracking document and get a unique URL to access your data from anywhere.
            </p>
            <div className="form-row">
              <label>Username:</label>
              <input
                type="text"
                placeholder="Alice"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                disabled={isLoading}
              />
            </div>
            <div className="form-row">
              <button
                onClick={handleCreateNew}
                disabled={isLoading}
                style={{
                  padding: '10px 20px',
                  fontSize: '16px',
                  background: isLoading ? '#ccc' : '#28a745',
                  color: 'white',
                  border: 'none',
                  borderRadius: '3px',
                  width: '100%',
                  cursor: isLoading ? 'not-allowed' : 'pointer',
                }}
              >
                {isLoading ? 'Creating...' : 'Create Document'}
              </button>
            </div>
          </div>

          {/* Load Existing Document */}
          <div style={{ flex: 1, border: '2px solid #ddd', borderRadius: '8px', padding: '20px' }}>
            <h3 className="container-header">Load Existing Document</h3>
            <p style={{ fontSize: '14px', color: '#666', marginBottom: '15px' }}>
              Enter your document URL to access your existing gym data.
            </p>
            <div className="form-row">
              <label>Document URL:</label>
              <input
                type="text"
                placeholder="automerge:..."
                value={existingUrl}
                onChange={(e) => setExistingUrl(e.target.value)}
                disabled={isLoading}
                style={{ fontFamily: 'monospace', fontSize: '12px' }}
              />
            </div>
            <div className="form-row">
              <button
                onClick={handleLoadExisting}
                disabled={isLoading}
                style={{
                  padding: '10px 20px',
                  fontSize: '16px',
                  background: isLoading ? '#ccc' : '#17a2b8',
                  color: 'white',
                  border: 'none',
                  borderRadius: '3px',
                  width: '100%',
                  cursor: isLoading ? 'not-allowed' : 'pointer',
                }}
              >
                {isLoading ? 'Loading...' : 'Load Document'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}


function AppContent({ mainUrl }: { mainUrl: AutomergeUrl }) {

  const [gymLog, changeGymLog] = useDocument<GymLog>(mainUrl);
  if (!gymLog) {
    return null;
  }

  if (gymLog.editingDocUrl !== null) {
    return (
      <EditingDocRouter
        gymLogUrl={mainUrl}
        editingDocUrl={gymLog.editingDocUrl}
        onDone={() => changeGymLog((d: GymLog) => {
          d.editingDocUrl = null;
        })}
      />
    );
  }

  if (gymLog.activeSessionUrl !== null) {
    return (
      <div>
        <div className="container">
          <ActiveSessionHeader sessionUrl={gymLog.activeSessionUrl} />
          <EditorModeContext.Provider value="session">
            <MainEditor gymLogUrl={mainUrl} sessionUrl={gymLog.activeSessionUrl}
              onDone={() => changeGymLog((d: GymLog) => {
                if (d.activeSessionUrl) {
                  d.completedSessions.push(d.activeSessionUrl)
                }
                d.activeSessionUrl = null;
              })} />
          </EditorModeContext.Provider>
        </div>
      </div>)
  }

  if (gymLog.editingExerciseName) {
    return (
      <div className="container">
        <ExerciseDocumentEditor gymLogUrl={mainUrl} />
      </div>
    );
  }

  // Main View
  return (
    <div id="main-menu-div" className="column-layout" style={{ display: "flex" }}>
      <SessionSetup gymLogUrl={mainUrl} />
      <TemplateContainer gymLogUrl={mainUrl} />
      <ExerciseLibrary gymLogUrl={mainUrl} />
    </div>
  )
}

function EditingDocRouter({ gymLogUrl, editingDocUrl, onDone }: {
  gymLogUrl: AutomergeUrl;
  editingDocUrl: AutomergeUrl;
  onDone: () => void;
}) {
  const [doc] = useDocument<Session | SessionTemplate>(editingDocUrl);

  if (!doc) {
    return <div className="container">Loading...</div>;
  }

  return (
    <div className="container">
      <EditorModeContext.Provider value={isSession(doc) ? "session" : "template"}>
        <MainEditor
          gymLogUrl={gymLogUrl}
          sessionUrl={editingDocUrl}
          onDone={onDone}
        />
      </EditorModeContext.Provider>
    </div>
  );

}

function ActiveSessionHeader({ sessionUrl }: { sessionUrl: AutomergeUrl }) {

  const [sessionDoc, _] = useDocument<Session>(sessionUrl);
  const [templateDoc] = useDocument<SessionTemplate>(sessionDoc?.template ?? undefined);

  const [currentTime, setCurrentTime] = React.useState(Date.now());
  React.useEffect(() => {
    const interval = setInterval(() => {
      setCurrentTime(Date.now());
    }, 1000);

    return () => clearInterval(interval);
  }, []);


  if (sessionDoc === undefined) return null;


  // Update timer every second

  const durationMs = currentTime - new Date(sessionDoc.startedAt).getTime();
  const durationSeconds = Math.floor(durationMs / 1000);
  const hours = Math.floor(durationSeconds / 3600);
  const minutes = Math.floor((durationSeconds % 3600) / 60);
  const seconds = durationSeconds % 60;

  const formatDuration = () => {
    if (hours > 0) {
      return `${hours}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
    }
    return `${minutes}:${seconds.toString().padStart(2, '0')}`;
  };

  return (
    <div className="active-session-header">
      <div className="info-container">
        <div className="session-secondary-info">
          <span className="session-time-info">{`⏱️ ${formatDuration()} (Started ${new Date(sessionDoc.startedAt).toLocaleTimeString()})`}</span>
        </div>
        <div className="session-secondary-info">
          {templateDoc &&
            <span className="session-template-info">{`📋 ${templateDoc.name}`}</span>
          }

          <span className="session-participants-info">
            {`👥 ${Object.entries(sessionDoc.participants)
              .map(([_, info]) => `${info.displayName}${isActive(info) ? '' : ` (left)`}`)
              .join(', ')}`}
          </span>
        </div>
      </div>
      <div className="compact-button-row">
        <button className="compact-btn btn-colors-subtle" title="Copy session share URL" onClick={() => {
          copyToClipboard(
            sessionUrl,
            'Session share URL copied to clipboard',
            'Copy the session share URL: '
          )
        }}>📤</button>
      </div>
    </div>

  )
}

function MainEditor({ gymLogUrl, sessionUrl, onDone }: { gymLogUrl: AutomergeUrl; sessionUrl: AutomergeUrl; onDone: () => void; }) {
  const [gymLog, changeGymLog] = useDocument<GymLog>(gymLogUrl);
  const [sessionDoc, changeSession] = useDocument<Session | SessionTemplate>(sessionUrl);
  const exerciseNameRef = React.useRef<HTMLInputElement>(null);

  if (gymLog === undefined || sessionDoc === undefined) return null;

  return (
    <div>
      {/* Header Row */}
      <div className="form-row" >
        {
          isSessionTemplate(sessionDoc) && (
            <input type="text" id="template-name-input" defaultValue={sessionDoc.name} placeholder="Push Day"
              onBlur={(e) => {
                changeSession((d) => { if (isSessionTemplate(d)) { d.name = e.target.value; } });
              }} />)
        }
      </div >

      <div id="template-exercises-builder">
        {sessionDoc.exercises.map((_, index) => (
          <ExerciseEditor key={index} gymLogUrl={gymLogUrl} sessionUrl={sessionUrl} exerciseIndex={index} />
        ))}

      </div>

      <div className="form-row">
        <ExerciseNameInput gymLogUrl={gymLogUrl} ref={exerciseNameRef} />
        <button
          onClick={async () => {

            console.log('ref.current:', exerciseNameRef.current);
            console.log('value:', exerciseNameRef.current?.value);

            if (!exerciseNameRef.current || !exerciseNameRef.current?.value.trim()) {
              alert('Exercise name cannot be empty.');
              return;
            }
            const name = exerciseNameRef.current.value;
            exerciseNameRef.current.value = ''; // Clear the input after adding

            const exerciseName = getOrCreateExercise_(name, gymLog.exerciseLibrary, gymLog.userId, changeGymLog);
            if (!exerciseName) {
              return;
            }

            let sets: ExerciseSet[] = [{}];

            try {
              // Try to find previous sets, but don't block on failure
              outerLoop: for (const sessionUrl of gymLog.completedSessions.toReversed()) {
                const sessionHandle = await repo.find<Session>(sessionUrl);
                const session = sessionHandle.doc();

                for (const exercise of session.exercises) {
                  if (exercise.name === exerciseName && exercise.sets.length > 0) {
                    sets = exercise.sets.map(set => {
                      const { loggedAt, loggedBy, performedBy, ...rest } = set;
                      return rest;
                    });

                    console.info('Found existing sets for', exerciseName);
                    break outerLoop;
                  }
                }
              }
            } catch (e) {
              console.warn('Could not prefill sets from history:', e);
              // Continue with default empty set
            }

            changeSession((d) => {
              d.exercises.push({
                name: name,
                sets: sets,
                notes: '',
              });
            });
          }}
        >
          Add Exercise
        </button>
      </div>

      {/* Done button */}
      <button
        className="ok-btn"
        onClick={() => onDone()}
      >
        Done
      </button>

    </div>);


  // // Initialize sortable for exercises
  // Sortable.create(exercisesBuilder, {
  //   animation: 150,
  //   handle: '.drag-handle', // Only allow dragging from elements with this class
  //   onEnd: (evt) => {
  //     const oldIndex = evt.oldIndex!;
  //     const newIndex = evt.newIndex!;

  //     if (oldIndex == newIndex) {
  //       return;
  //     }

  //     sessionHandle.change((d: Session | SessionTemplate) => {
  //       // Deep copy the exercise
  //       const exerciseToMove = JSON.parse(JSON.stringify(d.exercises[oldIndex]));
  //       // Remove and insert
  //       d.exercises.splice(oldIndex, 1);
  //       d.exercises.splice(newIndex, 0, exerciseToMove);
  //     });
  //   },
  // });
}


function AnalysisView({ gymLogUrl }: {
  gymLogUrl: AutomergeUrl;
}
) {
  const [gymLog] = useDocument<GymLog>(gymLogUrl);
  const repo = useRepo();
  const [sessions, setSessions] = React.useState<Session[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [selectedExercise, setSelectedExercise] = React.useState<string>('');
  const [activeTab, setActiveTab] = React.useState('progress');
  const [mainView, setMainView] = React.useState<'exercises' | 'activity'>('exercises');

  React.useEffect(() => {
    let cancelled = false;

    const loadSessions = async () => {
      if (!gymLog) return;

      const loaded: Session[] = [];
      const allSessionUrls = [
        ...gymLog.completedSessions,
        ...(gymLog.activeSessionUrl ? [gymLog.activeSessionUrl] : [])
      ];

      await Promise.all(
        allSessionUrls.map(async (url) => {
          try {
            const handle = await repo.find<Session>(url);
            const doc = await handle.doc();
            if (doc && !cancelled) {
              loaded.push(doc);
            }
          } catch (e) {
            console.error(`Failed to load session ${url}:`, e);
          }
        })
      );

      if (!cancelled) {
        // Sort by date chronologically for analysis
        loaded.sort((a, b) =>
          new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime()
        );
        setSessions(loaded);
        setLoading(false);
      }
    };

    loadSessions();

    return () => {
      cancelled = true;
    };
  }, [gymLog?.completedSessions, gymLog?.activeSessionUrl, repo]);

  // Auto-select first exercise when data loads
  React.useEffect(() => {
    if (gymLog && !selectedExercise) {
      const exerciseNames = Object.keys(gymLog.exerciseLibrary).sort();
      if (exerciseNames.length > 0) {
        setSelectedExercise(exerciseNames[0]);
      }
    }
  }, [gymLog, selectedExercise]);

  if (!gymLog || loading) {
    return <div className="container">Loading analysis data...</div>;
  }

  if (sessions.length === 0) {
    return (
      <div className="container">
        <h2 className="container-header">📊 Analysis</h2>
        <div className="empty-state">
          <p>No completed sessions found. Start tracking workouts to see your progress!</p>
        </div>
      </div>
    );
  }

  return (
    <div className="container">
      {/* Main View Navigation */}
      <div className="tab-container">
        <button
          className={`tab ${mainView === 'exercises' ? 'tab-active' : ''}`}
          onClick={() => setMainView('exercises')}
        >
          💪 Exercise Analysis
        </button>
        <button
          className={`tab ${mainView === 'activity' ? 'tab-active' : ''}`}
          onClick={() => setMainView('activity')}
        >
          📅 Workout Activity
        </button>
      </div>

      {mainView === 'exercises' && (
        <ExerciseAnalysis
          sessions={sessions}
          gymLog={gymLog}
          selectedExercise={selectedExercise}
          setSelectedExercise={setSelectedExercise}
          activeTab={activeTab}
          setActiveTab={setActiveTab}
        />
      )}

      {mainView === 'activity' && (
        <div>
          <div className="exercise-stats-row">
            <div className="stat-card">
              <span className="stat-icon">📊</span>
              <div className="stat-content">
                <div className="stat-value">{sessions.length}</div>
                <div className="stat-label">Total Sessions</div>
              </div>
            </div>
            <div className="stat-card">
              <span className="stat-icon">💪</span>
              <div className="stat-content">
                <div className="stat-value">{Object.keys(gymLog.exerciseLibrary).length}</div>
                <div className="stat-label">Exercises</div>
              </div>
            </div>
            <div className="stat-card">
              <span className="stat-icon">🔢</span>
              <div className="stat-content">
                <div className="stat-value">{getTotalSets(sessions)}</div>
                <div className="stat-label">Total Sets</div>
              </div>
            </div>
            <div className="stat-card">
              <span className="stat-icon">📅</span>
              <div className="stat-content">
                <div className="stat-value">{sessions.length > 0 ? Math.ceil((new Date().getTime() - new Date(sessions[0].startedAt).getTime()) / (1000 * 60 * 60 * 24)) : 0}</div>
                <div className="stat-label">Days Tracked</div>
              </div>
            </div>
          </div>

          <div className="chart-container">
            <CalendarHeatmap sessions={sessions} />
          </div>
        </div>
      )}
    </div>
  );
}


function ExerciseAnalysis({ sessions, gymLog, selectedExercise, setSelectedExercise, activeTab, setActiveTab }: {
  sessions: Session[];
  gymLog: GymLog;
  selectedExercise: string;
  setSelectedExercise: (exercise: string) => void;
  activeTab: string;
  setActiveTab: (tab: string) => void;
}) {
  const exerciseNames = Object.keys(gymLog.exerciseLibrary).sort((a, b) =>
    a.localeCompare(b)
  );

  const exerciseData = React.useMemo(() =>
    getExerciseData(sessions, selectedExercise),
    [sessions, selectedExercise]
  );

  const allSets = React.useMemo(() =>
    getAllSets(sessions, selectedExercise),
    [sessions, selectedExercise]
  );

  const bestSetsPerSession = React.useMemo(() =>
    getBestSetsPerSession(sessions, selectedExercise),
    [sessions, selectedExercise]
  );

  const stats = React.useMemo(() => {
    if (exerciseData.length === 0) {
      return { maxE1RM: 0, totalSessions: 0, totalSets: 0, improvement: 0 };
    }

    const maxE1RM = Math.max(...exerciseData.map(d => d.e1rm));
    const totalSets = allSets.length;
    const totalSessions = exerciseData.length;

    const improvement = exerciseData.length >= 2
      ? ((exerciseData[exerciseData.length - 1].e1rm - exerciseData[0].e1rm) / exerciseData[0].e1rm * 100)
      : 0;

    return { maxE1RM, totalSessions, totalSets, improvement };
  }, [exerciseData, allSets]);

  if (!selectedExercise) {
    return (
      <div className="exercise-analysis">
        <div className="empty-state">
          <p>Select an exercise to view analysis</p>
        </div>
      </div>
    );
  }

  const selectedExerciseDoc = gymLog.exerciseLibrary[selectedExercise];
  const isWeightBased = isWeightBasedExercise(selectedExerciseDoc);

  if (!isWeightBased) {
    return (
      <CardioAnalysis
        sessions={sessions}
        gymLog={gymLog}
        selectedExercise={selectedExercise}
        setSelectedExercise={setSelectedExercise}
      />
    );
  }

  return (
    <div className="exercise-analysis">
      <div className="exercise-selector">
        <label>Select Exercise:</label>
        <select
          value={selectedExercise}
          onChange={(e) => setSelectedExercise(e.target.value)}
        >
          {exerciseNames.map((name) => (
            <option key={name} value={name}>{name}</option>
          ))}
        </select>
      </div>

      <div className="exercise-stats-row">
        <div className="stat-card">
          <span className="stat-icon">🏆</span>
          <div className="stat-content">
            <div className="stat-value">{stats.maxE1RM.toFixed(1)}kg</div>
            <div className="stat-label">Best e1RM</div>
          </div>
        </div>
        <div className="stat-card">
          <span className="stat-icon">📈</span>
          <div className="stat-content">
            <div className="stat-value">{stats.improvement >= 0 ? '+' : ''}{stats.improvement.toFixed(1)}%</div>
            <div className="stat-label">Improvement</div>
            <div className="stat-subtitle">first → last</div>
          </div>
        </div>
        <div className="stat-card">
          <span className="stat-icon">🔢</span>
          <div className="stat-content">
            <div className="stat-value">{stats.totalSets}</div>
            <div className="stat-label">Total Sets</div>
          </div>
        </div>
        <div className="stat-card">
          <span className="stat-icon">📅</span>
          <div className="stat-content">
            <div className="stat-value">{stats.totalSessions}</div>
            <div className="stat-label">Sessions</div>
          </div>
        </div>
      </div>

      <div className="tab-container">
        {[
          { id: 'progress', label: '📈 1RM Progress' },
          { id: 'scatter', label: '⚡ Weight vs Reps' },
          { id: 'volume', label: '📊 Volume' },
          { id: 'history', label: '📋 History' },
        ].map(tab => (
          <button
            key={tab.id}
            className={`tab ${activeTab === tab.id ? 'tab-active' : ''}`}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="chart-container">
        {activeTab === 'progress' && (
          <ProgressChart exerciseData={exerciseData} exerciseName={selectedExercise} />
        )}
        {activeTab === 'scatter' && (
          <ScatterChart sets={bestSetsPerSession} exerciseName={selectedExercise} />
        )}
        {activeTab === 'volume' && (
          <VolumeChart exerciseData={exerciseData} exerciseName={selectedExercise} />
        )}
        {activeTab === 'history' && (
          <ExerciseHistory exerciseData={exerciseData} />
        )}
      </div>
    </div>
  );
}

function CardioAnalysis({ sessions, gymLog, selectedExercise, setSelectedExercise }: {
  sessions: Session[];
  gymLog: GymLog;
  selectedExercise: string;
  setSelectedExercise: (exercise: string) => void;
}) {
  const [activeTab, setActiveTab] = React.useState('combined');

  const exerciseNames = Object.keys(gymLog.exerciseLibrary).sort((a, b) =>
    a.localeCompare(b)
  );

  const cardioData = React.useMemo(() =>
    getCardioExerciseData(sessions, selectedExercise),
    [sessions, selectedExercise]
  );

  const stats = React.useMemo(() => {
    if (cardioData.length === 0) {
      return {
        totalDuration: 0,
        avgDuration: 0,
        maxDuration: 0,
        totalDistance: 0,
        avgDistance: 0,
        maxDistance: 0,
        totalSessions: 0,
        hasDistance: false
      };
    }

    const totalDuration = cardioData.reduce((sum, d) => sum + d.totalDuration_s, 0);
    const totalDistance = cardioData.reduce((sum, d) => sum + d.totalDistance_m, 0);
    const totalSessions = cardioData.length;
    const avgDuration = totalDuration / totalSessions;
    const maxDuration = Math.max(...cardioData.map(d => d.totalDuration_s));
    const maxDistance = Math.max(...cardioData.map(d => d.totalDistance_m));
    const avgDistance = totalDistance / totalSessions;
    const hasDistance = totalDistance > 0;

    return { totalDuration, avgDuration, maxDuration, totalDistance, avgDistance, maxDistance, totalSessions, hasDistance };
  }, [cardioData]);

  if (!selectedExercise) {
    return (
      <div className="exercise-analysis">
        <div className="empty-state">
          <p>Select an exercise to view analysis</p>
        </div>
      </div>
    );
  }

  if (cardioData.length === 0) {
    return (
      <div className="exercise-analysis">
        <div className="exercise-selector">
          <label>Select Exercise:</label>
          <select
            value={selectedExercise}
            onChange={(e) => setSelectedExercise(e.target.value)}
          >
            {exerciseNames.map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>
        </div>

        <div className="empty-state">
          <p>No duration data recorded for "{selectedExercise}" yet.</p>
          <p>Start logging sets with duration to see cardio analysis.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="exercise-analysis">
      <div className="exercise-selector">
        <label>Select Exercise:</label>
        <select
          value={selectedExercise}
          onChange={(e) => setSelectedExercise(e.target.value)}
        >
          {exerciseNames.map((name) => (
            <option key={name} value={name}>{name}</option>
          ))}
        </select>
      </div>

      <div className="exercise-stats-row">
        <div className="stat-card">
          <span className="stat-icon">⏱️</span>
          <div className="stat-content">
            <div className="stat-value">{`${formatDuration(stats.totalDuration)} | ${formatDuration(stats.maxDuration)}`}</div>
            <div className="stat-label">Total | Max</div>
          </div>
        </div>
        {stats.hasDistance && (
        <div className="stat-card">
          <span className="stat-icon">📏</span>
          <div className="stat-content">
            <div className="stat-value">{`${formatDistance(stats.totalDistance)}/${formatDistance(stats.maxDistance)}`}</div>
            <div className="stat-label">Total/Max</div>
          </div>
        </div>
        )}
        <div className="stat-card">
          <span className="stat-icon">📅</span>
          <div className="stat-content">
            <div className="stat-value">{stats.totalSessions}</div>
            <div className="stat-label">Sessions</div>
          </div>
        </div>
      </div>

      <div className="tab-container">
        {[
          { id: 'combined', label: '📈 Combined' },
          { id: 'history', label: '📋 History' },
        ].map(tab => (
          <button
            key={tab.id}
            className={`tab ${activeTab === tab.id ? 'tab-active' : ''}`}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="chart-container">
        {activeTab === 'combined' && (
          <CardioCombinedTimeseriesChart cardioData={cardioData} exerciseName={selectedExercise} showDistance={true} />
        )}
        {activeTab === 'history' && (
          <CardioHistory cardioData={cardioData} />
        )}
      </div>
    </div>
  );
}

// Epley formula for estimated 1RM
function calculate1RM(weight: number, reps: number): number {
  if (reps === 1) return weight;
  if (reps === 0 || !weight) return 0;
  return weight * (1 + reps / 30);
}

// Get best set from a session (highest e1RM)
function getBestSet(sets: ExerciseSet[]): (ExerciseSet & { e1rm: number }) | null {
  let best: (ExerciseSet & { e1rm: number }) | null = null;
  let bestE1RM = 0;

  for (const set of sets) {
    if (set.weight_kg && set.reps) {
      const e1rm = calculate1RM(set.weight_kg, set.reps);
      if (e1rm > bestE1RM) {
        bestE1RM = e1rm;
        best = { ...set, e1rm };
      }
    }
  }
  return best;
}

interface ExerciseDataPoint {
  date: Date;
  weight: number;
  reps: number;
  e1rm: number;
  allSets: ExerciseSet[];
}

// Extract exercise data from sessions
function getExerciseData(sessions: Session[], exerciseName: string): ExerciseDataPoint[] {
  const data: ExerciseDataPoint[] = [];

  for (const session of sessions) {
    const exercise = session.exercises.find(e => e.name === exerciseName);
    if (exercise && exercise.sets.length > 0) {
      const bestSet = getBestSet(exercise.sets);
      if (bestSet && bestSet.weight_kg && bestSet.reps) {
        data.push({
          date: new Date(session.startedAt),
          weight: bestSet.weight_kg,
          reps: bestSet.reps,
          e1rm: bestSet.e1rm,
          allSets: exercise.sets,
        });
      }
    }
  }

  return data.sort((a, b) => a.date.getTime() - b.date.getTime());
}

interface SetDataPoint {
  date: Date;
  weight: number;
  reps: number;
  e1rm: number;
  exercise_idx: number;
  session_idx: number;
}

// Get all sets for analysis
function getAllSets(sessions: Session[], exerciseName: string): SetDataPoint[] {
  const sets: SetDataPoint[] = [];

  sessions.forEach((session, session_index) => {
    const exercise = session.exercises.find(e => e.name === exerciseName);
    if (!exercise) return;

    exercise.sets.forEach((set, exercise_index) => {
      if (set.weight_kg && set.reps) {
        sets.push({
          date: new Date(session.startedAt),
          weight: set.weight_kg,
          reps: set.reps,
          e1rm: calculate1RM(set.weight_kg, set.reps),
          exercise_idx: exercise_index,
          session_idx: session_index,
        });
      }
    });
  });

  return sets.sort((a, b) => a.date.getTime() - b.date.getTime());
}

function getBestSetsPerSession(sessions: Session[], exerciseName: string): SetDataPoint[] {
  const sets: SetDataPoint[] = [];

  sessions.forEach((session, session_index) => {
    const exercise = session.exercises.find(e => e.name === exerciseName);
    if (!exercise) return;

    const bestSet = maxBy(exercise.sets, (set) => calculate1RM(set.weight_kg!, set.reps!));
    if (!bestSet || !bestSet.weight_kg || !bestSet.reps) return;
    sets.push({
      date: new Date(session.startedAt),
      weight: bestSet.weight_kg,
      reps: bestSet.reps,
      e1rm: calculate1RM(bestSet.weight_kg, bestSet.reps),
      exercise_idx: exercise.sets.indexOf(bestSet),
      session_idx: session_index,
    });
  });

  return sets.sort((a, b) => a.date.getTime() - b.date.getTime());
}

function getTotalSets(sessions: Session[]): number {
  return sessions.reduce((total, session) => {
    return total + session.exercises.reduce((exerciseTotal, exercise) => {
      return exerciseTotal + exercise.sets.length;
    }, 0);
  }, 0);
}

// Cardio analysis functions
interface CardioDataPoint {
  date: Date;
  totalDuration_s: number;
  totalDistance_m: number;
  sessionCount: number;
  allSets: ExerciseSet[];
}

// Extract cardio exercise data from sessions (total duration and distance per session)
function getCardioExerciseData(sessions: Session[], exerciseName: string): CardioDataPoint[] {
  const data: CardioDataPoint[] = [];

  for (const session of sessions) {
    const exercise = session.exercises.find(e => e.name === exerciseName);
    if (exercise && exercise.sets.length > 0) {
      // Sum up all durations and distances in this session for this exercise
      const totalDuration = exercise.sets.reduce((sum, set) => {
        return sum + (set.duration_seconds || 0);
      }, 0);

      const totalDistance = exercise.sets.reduce((sum, set) => {
        return sum + (set.distance_m || 0);
      }, 0);

      // Only include if there's actual duration or distance data
      if (totalDuration > 0 || totalDistance > 0) {
        data.push({
          date: new Date(session.startedAt),
          totalDuration_s: totalDuration,
          totalDistance_m: totalDistance,
          sessionCount: 1,
          allSets: exercise.sets,
        });
      }
    }
  }

  return data.sort((a, b) => a.date.getTime() - b.date.getTime());
}

// Cardio Chart Component - shows duration and optionally distance
function CardioCombinedTimeseriesChart({ cardioData, exerciseName, showDistance }: {
  cardioData: CardioDataPoint[];
  exerciseName: string;
  showDistance?: boolean;
}) {
  if (cardioData.length === 0) {
    return <div className="empty-chart">No data for this exercise</div>;
  }

  const hasDistance = showDistance && cardioData.some(d => d.totalDistance_m > 0);

  const data: any[] = [{
    x: cardioData.map(d => d.date),
    y: cardioData.map(d => d.totalDuration_s / 60), // Convert to minutes for chart
    type: 'scatter',
    mode: 'lines+markers',
    name: 'Duration',
    line: {
      color: '#10b981',
      width: 2,
    },
    marker: {
      size: 8,
      color: '#10b981',
    },
    yaxis: 'y'
  }];

  // Add distance trace if distance data exists
  if (hasDistance) {
    data.push({
      x: cardioData.map(d => d.date),
      y: cardioData.map(d => d.totalDistance_m),
      type: 'scatter',
      mode: 'lines+markers',
      name: 'Distance',
      line: {
        color: '#3b82f6',
        width: 2,
      },
      marker: {
        size: 8,
        color: '#3b82f6',
      },
      yaxis: 'y2'
    });
  }

  const layout: any = {
    title: {
      text: hasDistance ? `Duration & Distance Over Time - ${exerciseName}` : `Duration Over Time - ${exerciseName}`,
      font: { size: 16, color: '#1f2937' },
    },
    xaxis: {
      title: 'Date',
      type: 'date',
      gridcolor: '#e5e7eb',
    },
    yaxis: {
      title: 'Duration (minutes)',
      gridcolor: '#e5e7eb',
      rangemode: 'tozero',
      titlefont: { color: '#10b981' },
      tickfont: { color: '#10b981' },
    },
    plot_bgcolor: '#f9fafb',
    paper_bgcolor: 'white',
    margin: { t: 60, r: hasDistance ? 60 : 40, b: 60, l: 60 },
    hovermode: 'closest',
    showlegend: hasDistance,
    legend: { x: 0.5, xanchor: 'center', y: -0.2, orientation: 'h' }
  };

  // Add second y-axis for distance if needed
  if (hasDistance) {
    layout.yaxis2 = {
      title: 'Distance (m)',
      overlaying: 'y',
      side: 'right',
      rangemode: 'tozero',
      gridcolor: 'transparent',
      titlefont: { color: '#3b82f6' },
      tickfont: { color: '#3b82f6' },
    };
  }

  const config = {
    responsive: true,
    displayModeBar: false,
  };

  return <Plot data={data} layout={layout} config={config} style={{ width: '100%', height: '400px' }} />;
}

// 1RM Progress Chart Component
function ProgressChart({ exerciseData, exerciseName }: { exerciseData: ExerciseDataPoint[], exerciseName: string }) {
  if (exerciseData.length === 0) {
    return <div className="empty-chart">No data for this exercise</div>;
  }

  const data = [{
    x: exerciseData.map(d => d.date),
    y: exerciseData.map(d => d.e1rm),
    type: 'scatter',
    mode: 'lines+markers',
    name: 'Estimated 1RM',
    line: {
      color: '#10b981',
      width: 3,
      shape: 'spline',
    },
    marker: {
      size: 10,
      color: '#10b981',
      line: { color: '#fff', width: 2 },
    },
    hovertemplate: '<b>%{x|%b %d}</b><br>e1RM: %{y:.1f}kg<extra></extra>',
  }];

  const layout = {
    title: {
      text: `${exerciseName} - Estimated 1RM Progress`,
      font: { family: 'system-ui', size: 16, color: '#1f2937' },
    },
    xaxis: {
      title: 'Date',
      gridcolor: '#e5e7eb',
      linecolor: '#d1d5db',
    },
    yaxis: {
      title: 'Weight (kg)',
      gridcolor: '#e5e7eb',
      linecolor: '#d1d5db',
    },
    paper_bgcolor: 'rgba(0,0,0,0)',
    plot_bgcolor: 'rgba(0,0,0,0)',
    margin: { t: 50, r: 20, b: 50, l: 60 },
    hovermode: 'closest',
  };

  const config = { responsive: true, displayModeBar: false };

  return (
    <Plot
      data={data}
      layout={layout}
      config={config}
      style={{ width: '100%', height: '350px' }}
    />
  );
}

// Weight vs Reps Scatter Plot
function ScatterChart({ sets, exerciseName }: { sets: SetDataPoint[], exerciseName: string }) {
  if (sets.length === 0) {
    return <div className="empty-chart">No data for this exercise</div>;
  }

  // Calculate normalized time values (0 = oldest, 1 = newest)
  const allTimes = sets.map(s => s.date.getTime());
  const minDate = Math.min(...allTimes);
  const maxDate = Math.max(...allTimes);

  // Group sets by point, keeping track of all timestamps at each location
  const pointData = new Map<string, { reps: number, weight: number, times: number[] }>();
  sets.forEach(set => {
    const key = `${set.reps}-${set.weight}`;
    const existing = pointData.get(key);
    if (existing) {
      existing.times.push(set.date.getTime());
    } else {
      pointData.set(key, {
        reps: set.reps,
        weight: set.weight,
        times: [set.date.getTime()]
      });
    }
  });

  // Sort times within each point (oldest first)
  pointData.forEach(data => data.times.sort((a, b) => a - b));

  // Create concentric rings for duplicates, colored by date
  // Earliest on outside (ringIndex 0 = oldest), latest in middle
  const baseSize = 12;
  const ringGap = 6;

  const maxOccurrences = Math.max(...[...pointData.values()].map(d => d.times.length));
  const ringTraces = [];

  // Create rings from oldest (largest) to second-newest
  // ringIndex 0 = oldest occurrence (outermost ring)
  for (let ringIndex = 0; ringIndex < maxOccurrences - 1; ringIndex++) {
    const pointsWithThisRing = [...pointData.values()]
      .filter(d => d.times.length > ringIndex + 1)  // Has enough occurrences
      .map(d => ({
        reps: d.reps,
        weight: d.weight,
        time: d.times[ringIndex],  // Oldest times get outer rings
        ringSize: d.times.length - 1 - ringIndex,  // How far from center
      }));

    if (pointsWithThisRing.length > 0) {
      ringTraces.push({
        x: pointsWithThisRing.map(d => d.reps),
        y: pointsWithThisRing.map(d => d.weight),
        type: 'scatter' as const,
        mode: 'markers' as const,
        marker: {
          size: pointsWithThisRing.map(d => baseSize + d.ringSize * ringGap),
          color: pointsWithThisRing.map(d => d.time),
          colorscale: 'Viridis',
          cmin: minDate,
          cmax: maxDate,
          opacity: 0.8,
          line: {
            color: 'rgba(255, 255, 255, 0.5)',
            width: 1,
          },
        },
        hoverinfo: 'skip' as const,
        showlegend: false,
      });
    }
  }

  // Helper to format all dates for a point
  const formatDates = (times: number[]) => {
    return times
      .map(t => new Date(t).toLocaleDateString())
      .join('<br>');
  };

  // Main trace shows the newest occurrence at each point (center)
  const trace = {
    x: sets.map(d => d.reps),
    y: sets.map(d => d.weight),
    type: 'scatter' as const,
    mode: 'lines+markers' as const,
    marker: {
      size: baseSize,
      color: allTimes,
      colorscale: 'Viridis',
      cmin: minDate,
      cmax: maxDate,
      line: { color: '#fff', width: 1 },
    },
    line: {
      color: 'rgba(150, 150, 150, 0.4)',
      width: 2,
    },
    text: sets.map(d => {
      const key = `${d.reps}-${d.weight}`;
      const data = pointData.get(key)!;
      const e1rm = calculate1RM(d.weight, d.reps);
      return `<b>e1RM:</b> ${e1rm.toFixed(1)}kg<br>` +
        `<b>Sessions:</b><br>${formatDates(data.times)}`;
    }),
    hovertemplate: '<b>%{y} kg × %{x} reps</b><br>%{text}<extra></extra>',
    hoverlabel: {
      bgcolor: '#f3f4f6',  // Neutral dark gray
      bordercolor: '#6b7280',
      font: { color: '#6b7280', size: 12 },
    },
    showlegend: false,
  };

  const data = [
    ...ringTraces,  // Rings in order (outer first)
    trace,          // Center points last (on top)
  ].filter(Boolean);

  const layout = {
    title: {
      text: `${exerciseName} - Weight vs Reps`,
      font: { family: 'system-ui', size: 16, color: '#1f2937' },
    },
    xaxis: {
      title: {
        text: 'Reps',
        font: { size: 14, color: '#374151' }
      },
      gridcolor: '#e5e7eb',
      linecolor: '#d1d5db',
      dtick: 1,
    },
    yaxis: {
      title: {
        text: 'Weight (kg)',
        font: { size: 14, color: '#374151' }
      },
      gridcolor: '#e5e7eb',
      linecolor: '#d1d5db',
    },
    paper_bgcolor: 'rgba(0,0,0,0)',
    plot_bgcolor: 'rgba(0,0,0,0)',
    margin: { t: 50, r: 20, b: 50, l: 60 },
    hovermode: 'closest',
  };

  const config = { responsive: true, displayModeBar: false };

  return (
    <Plot
      data={data}
      layout={layout}
      config={config}
      style={{ width: '100%', height: '350px' }}
    />
  );
}

// Volume Chart (total weight lifted per session)
function VolumeChart({ exerciseData, exerciseName }: { exerciseData: ExerciseDataPoint[], exerciseName: string }) {
  if (exerciseData.length === 0) {
    return <div className="empty-chart">No data for this exercise</div>;
  }

  // Calculate volume for each session
  const volumes = exerciseData.map(d => ({
    date: d.date,
    volume: d.allSets.reduce((sum, set) => {
      return sum + (set.weight_kg || 0) * (set.reps || 0);
    }, 0),
  }));

  const data = [{
    x: volumes.map(d => d.date),
    y: volumes.map(d => d.volume),
    type: 'bar',
    marker: {
      color: '#8b5cf6',
      line: { color: '#7c3aed', width: 1 },
    },
    hovertemplate: '<b>%{x|%b %d}</b><br>Volume: %{y:.0f}kg<extra></extra>',
  }];

  const layout = {
    title: {
      text: `${exerciseName} - Session Volume`,
      font: { family: 'system-ui', size: 16, color: '#1f2937' },
    },
    xaxis: {
      title: 'Date',
      gridcolor: '#e5e7eb',
      linecolor: '#d1d5db',
    },
    yaxis: {
      title: 'Total Volume (kg)',
      gridcolor: '#e5e7eb',
      linecolor: '#d1d5db',
    },
    paper_bgcolor: 'rgba(0,0,0,0)',
    plot_bgcolor: 'rgba(0,0,0,0)',
    margin: { t: 50, r: 20, b: 50, l: 60 },
    bargap: 0.3,
  };

  const config = { responsive: true, displayModeBar: false };

  return (
    <Plot
      data={data}
      layout={layout}
      config={config}
      style={{ width: '100%', height: '350px' }}
    />
  );
}

// Calendar Heatmap Component
function CalendarHeatmap({ sessions }: { sessions: Session[] }) {
  if (sessions.length === 0) {
    return <div className="empty-chart">No sessions recorded</div>;
  }

  const sessionCountByDate = countBy(sessions, (session) => new Date(session.startedAt).toISOString().split('T')[0]);
  const dates = Object.keys(sessionCountByDate).sort();

  if (dates.length === 0) {
    return <div className="empty-chart">No sessions recorded</div>;
  }

  // Generate all dates from first session to today
  const startDate = new Date(dates[0]);
  const endDate = new Date();
  const allDates = [];
  const currentDate = new Date(startDate);

  while (currentDate <= endDate) {
    allDates.push(currentDate.toISOString().split('T')[0]);
    currentDate.setUTCDate(currentDate.getUTCDate() + 1);
  }

  // Organize by week
  const weeks: number[] = [];
  const weekdays: number[] = [];
  const values: number[] = [];
  const hoverTexts: string[] = [];

  allDates.forEach((date, i) => {
    const d = new Date(date);
    const week = Math.floor(i / 7);
    const day = d.getDay();

    weeks.push(week);
    weekdays.push(day);
    values.push(sessionCountByDate[date] || 0);
    hoverTexts.push(`${date}: ${sessionCountByDate[date] || 0} session(s)`);
  });

  const data = [{
    x: weeks,
    y: weekdays,
    z: values,
    type: 'heatmap',
    colorscale: [
      [0, '#ebedf0'],
      [0.25, '#9be9a8'],
      [0.5, '#40c463'],
      [0.75, '#30a14e'],
      [1, '#216e39'],
    ],
    showscale: false,
    text: hoverTexts,
    hovertemplate: '%{text}<extra></extra>',
    xgap: 2,
    ygap: 2,
  }];

  const layout = {
    title: {
      text: 'Workout Activity',
      font: { family: 'system-ui', size: 16, color: '#1f2937' },
    },
    yaxis: {
      tickmode: 'array',
      tickvals: [0, 1, 2, 3, 4, 5, 6],
      ticktext: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
      autorange: 'reversed',
    },
    xaxis: {
      showticklabels: false,
      showgrid: false,
    },
    paper_bgcolor: 'rgba(0,0,0,0)',
    plot_bgcolor: 'rgba(0,0,0,0)',
    margin: { t: 50, r: 20, b: 20, l: 40 },
  };

  const config = { responsive: true, displayModeBar: false };

  return (
    <Plot
      data={data}
      layout={layout}
      config={config}
      style={{ width: '100%', height: '200px' }}
    />
  );
}

function ExerciseHistory({ exerciseData }: { exerciseData: ExerciseDataPoint[] }) {
  if (exerciseData.length === 0) {
    return <div className="empty-chart">No data for this exercise</div>;
  }

  return (
    <div className="exercise-history">
      <h4>Session History</h4>
      <div className="history-table">
        <div className="history-header">
          <span>Date</span>
          <span>Best Set</span>
          <span>e1RM</span>
          <span>Sets</span>
        </div>
        {[...exerciseData].reverse().map((d, i) => (
          <div key={i} className="history-row">
            <span>{d.date.toLocaleDateString()}</span>
            <span>{d.weight}kg × {d.reps}</span>
            <span>{d.e1rm.toFixed(1)}kg</span>
            <span>{d.allSets.length}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function CardioHistory({ cardioData }: { cardioData: CardioDataPoint[] }) {
  if (cardioData.length === 0) {
    return <div className="empty-chart">No data for this exercise</div>;
  }

  return (
    <div className="exercise-history">
      <h4>Session History</h4>
      <div className="history-table">
        <div className="history-header">
          <span>Date</span>
          <span>Duration</span>
          <span>Distance</span>
          <span>Sets</span>
        </div>
        {[...cardioData].reverse().map((d, i) => (
          <div key={i} className="history-row">
            <span>{d.date.toLocaleDateString()}</span>
            <span>{d.totalDuration_s > 0 ? formatDuration(d.totalDuration_s) : '-'}</span>
            <span>{d.totalDistance_m > 0 ? `${d.totalDistance_m.toFixed(1)}m` : '-'}</span>
            <span>{d.allSets.length}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function DebugInfo({ mainUrl }: { mainUrl: AutomergeUrl }) {
  const [gymLog, _] = useDocument<GymLog>(mainUrl);
  const [serializedDoc, setSerializedDoc] = React.useState<string>();
  const [isOpen, setIsOpen] = React.useState(false);

  React.useEffect(() => {
    if (!gymLog) {
      return;
    }

    let cancelled = false;

    const fetchDebugInfo = async () => {
      const serializedDocResult = await serialize_(mainUrl, gymLog, repo);

      if (!cancelled) {
        setSerializedDoc(serializedDocResult);
      }
    }

    fetchDebugInfo();

    return () => {
      cancelled = true;
    };
  }, [gymLog, mainUrl]);

  if (!gymLog) {
    return null;
  }


  return (<div className="container" id="debug-container">
    <details
      className="content-details"
      open={isOpen}
      onToggle={(e) => setIsOpen((e.target as HTMLDetailsElement).open)}
    >
      <summary className="container-header">Debug Info</summary>
      {isOpen && (
        <pre id="debug-output">{serializedDoc ?? 'Loading...'}</pre>
      )}
    </details>
  </div>);
}

function UserInfo({ mainUrl, onLogout, view, setView }: {
  mainUrl: AutomergeUrl;
  onLogout: () => void;
  view: AppView;
  setView: (view: AppView) => void;
}) {
  const [gymLog] = useDocument<GymLog>(mainUrl);
  const repo = useRepo();
  const [isMenuOpen, setIsMenuOpen] = React.useState(false);

  if (!gymLog) {
    return null;
  }

  const handleExportJson = async () => {
    try {
      const json = await serialize_(mainUrl, gymLog, repo);
      await navigator.clipboard.writeText(json);
      alert('JSON exported to clipboard');
    } catch (e) {
      console.error('Failed to export JSON:', e);
      alert('Failed to export JSON');
    }
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(mainUrl);
      alert('URL copied to clipboard');
    } catch (e) {
      console.error('Failed to copy URL:', e);
      alert('Failed to copy URL');
    }
  };

  return (
    <div className="container user-info">
      {/* Navigation */}
      <nav className="nav-bar">
        <button
          className={`btn-subtle ${view === 'main' ? 'nav-btn--active' : 'btn-colors-subtle'}`}
          onClick={() => setView('main')}
          disabled={view === 'main'}
        >
          📓 Tracker
        </button>
        <button
          className={`btn-subtle ${view === 'analysis' ? 'nav-btn--active' : 'btn-colors-subtle'}`}
          onClick={() => setView('analysis')}
          disabled={view === 'analysis'}
        >
          📊 Analysis
        </button>
      </nav>

      <div className="user-actions">
        <div className="user-menu">
          <button
            className="user-menu-toggle btn-subtle btn-colors-subtle"
            onClick={() => setIsMenuOpen(!isMenuOpen)}
            aria-label="User menu"
          >
            <span className="user-avatar">{gymLog.displayName}</span>
            <span className="menu-arrow">{isMenuOpen ? '▲' : '▼'}</span>
          </button>

          {isMenuOpen && (
            <div className="user-menu-dropdown">
              <button
                className="user-menu-item"
                onClick={() => { handleExportJson(); setIsMenuOpen(false); }}
              >
                📤 Export JSON
              </button>
              <button
                className="user-menu-item"
                onClick={() => { handleCopyUrl(); setIsMenuOpen(false); }}
              >
                🔗 Copy URL
              </button>
              <button
                className="user-menu-item user-menu-item--danger"
                onClick={() => { onLogout(); setIsMenuOpen(false); }}
              >
                🚪 Logout
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function LoadingScreen({ onLogout }: {
  onLogout: () => void;
}) {
  return (
    <div id="loading-screen">
      <h2>Loading...</h2>
      <p>Initializing Automerge CRDT...</p>
      <button className="btn-subtle btn-colors-subtle" onClick={onLogout}>
        Logout
      </button>
    </div>
  );
}

async function loadExistingDocument_(url: AutomergeUrl, repo: Repo): Promise<AutomergeUrl> {
  console.log('Attempting to load main document with ID:', url);
  const handle = await repo.find<GymLog>(url);
  if (!handle) {
    throw new Error('Failed to load document. Please check the URL.');
  }

  await performMigrations(handle, repo);

  localStorage.setItem(MAIN_DOC_URL_KEY, handle.url);
  return handle.url;
}

async function startSession_(gymLog: GymLog, changeGymLog: (fn: (d: GymLog) => void) => void, templateUrl: AutomergeUrl | null = null) {
  let exercises: Exercise[] = [];
  if (templateUrl) {
    const templateHandle = repo.find<SessionTemplate>(templateUrl);
    exercises = (await templateHandle).doc().exercises;
  }

  const now = new Date().toISOString();
  const newSessionHandle = repo.create<Session>({
    participants: {
      [gymLog.userId]: {
        displayName: gymLog.displayName,
        joinedAt: now,
        leftAt: null,
      },
    },
    exercises: exercises,
    startedAt: now,
    createdBy: gymLog.userId,
    template: templateUrl,
  });
  changeGymLog((d: GymLog) => {
    d.activeSessionUrl = newSessionHandle.url;
  });
}

async function joinSessionFromUrlPrompt_(gymLog: GymLog, changeGymLog: (fn: (d: GymLog) => void) => void) {
  const url = promptUrlInput('Enter session URL to join:', 'automerge:...');
  if (!url) {
    return;
  }

  const retrievedDocumentHandle = await repo.find<Session>(url);
  const retrievedDocument = retrievedDocumentHandle.doc();

  if (!isSession(retrievedDocument)) {
    alert('Provided URL did not point to a Session');
    return;
  }

  retrievedDocumentHandle.change((d: Session) => {
    d.participants[gymLog.userId] = {
      displayName: gymLog.displayName,
      joinedAt: new Date().toISOString(),
      leftAt: null,
    };
  });
  changeGymLog((d: GymLog) => {
    d.activeSessionUrl = retrievedDocumentHandle.url;
  });
}

function isActive(participant: ParticipantInfo): boolean {
  return participant.leftAt === null;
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

function convertKgToDisplayUnit(kg: number, unit: string): number {
  switch (unit) {
    case 'lb':
      return kg * 2.20462;
    case 'kg':
    default:
      return kg;
  }
}

function convertSecondsToDisplayUnit(seconds: number, unit: string): number {
  switch (unit) {
    case 'h':
      return seconds / 3600;
    case 'm':
      return seconds / 60;
    case 's':
    default:
      return seconds;
  }
}

function convertMetersToDisplayUnit(meters: number, unit: string): number {
  switch (unit) {
    case 'km':
      return meters / 1000.0;
    case 'mi':
      return meters / 1609.0;
    case 'm':
    default:
      return meters;
  }
}

function convertDistanceToM(value: number, unit: string): number {
  switch (unit) {
    case 'mi':
      return value * 1609.34;
    case 'm':
      return value;
    case 'km':
    default:
      return value * 1000.0;
  }
}

function convertMToDisplayUnit(m: number, unit: string): number {
  switch (unit) {
    case 'mi':
      return m / 1609.34;
    case 'm':
      return m;
    case 'km':
    default:
      return m / 1000;
  }
}

function SessionSetup({
  gymLogUrl,
}: {
  gymLogUrl: AutomergeUrl;
}) {
  const [gymLog, changeGymLog] = useDocument<GymLog>(gymLogUrl);
  const [isDetailsOpen, setIsDetailsOpen] = React.useState(false);

  if (!gymLog) {
    return null;
  }

  const hasCompletedSessions = gymLog.completedSessions.length > 0;

  return (
    <div className="container">
      <h3 className="container-header">Sessions</h3>

      <div className="compact-button-row">
        <button className="compact-btn ok-btn" onClick={() => startSession_(gymLog, changeGymLog)}>
          ▶
        </button>
        <button className="compact-btn btn-colors-subtle" onClick={() => joinSessionFromUrlPrompt_(gymLog, changeGymLog)}>
          📥
        </button>
      </div>

      {hasCompletedSessions && (
        <details
          className="content-details"
          open={isDetailsOpen}
          onToggle={(e) => setIsDetailsOpen((e.target as HTMLDetailsElement).open)}
        >
          <summary>
            {`${gymLog.completedSessions.length} completed sessions`}
          </summary>
          {isDetailsOpen && (
            <div className="content-list">
              {gymLog.completedSessions.toReversed().map((sessionUrl) => (
                <SessionListElement
                  key={sessionUrl}
                  sessionUrl={sessionUrl}
                  changeGymLog={changeGymLog}
                />
              ))}
            </div>
          )}
        </details>
      )}
    </div>
  );
}


function TemplateContainer({
  gymLogUrl,
}: {
  gymLogUrl: AutomergeUrl;
}) {
  const [gymLog, changeGymLog] = useDocument<GymLog>(gymLogUrl);
  const [isDetailsOpen, setIsDetailsOpen] = React.useState(false);

  if (!gymLog) {
    return null;
  }

  const hasTemplates = gymLog.sessionTemplates.length > 0;

  return (
    <div className="container">
      <h3 className="container-header">Plans</h3>

      <div className="compact-button-row">
        <button
          className="compact-btn btn-colors-subtle"
          style={{ fontWeight: 'bolder' }}
          onClick={() => createAndEditTemplate_(gymLog, changeGymLog)}
        >
          ➕
        </button>
        <button
          className="compact-btn btn-colors-subtle"
          onClick={() => loadTemplateFromUrlPrompt_(gymLog, changeGymLog)}
        >
          📥
        </button>
      </div>

      {hasTemplates && (
        <details
          className="content-details"
          open={isDetailsOpen}
          onToggle={(e) => setIsDetailsOpen((e.target as HTMLDetailsElement).open)}
        >
          <summary>
            {gymLog.sessionTemplates.length} session plans
          </summary>
          {isDetailsOpen && (
            <TemplateList
              gymLog={gymLog}
              changeGymLog={changeGymLog}
            />
          )}
        </details>
      )}
    </div>
  );
}

function TemplateList({ gymLog, changeGymLog }: {
  gymLog: GymLog;
  changeGymLog: (fn: (d: GymLog) => void) => void;
}) {
  return (
    <div className="content-list">
      {gymLog.sessionTemplates.map((templateUrl) => (
        <TemplateListElement
          key={templateUrl}
          templateUrl={templateUrl}
          gymLog={gymLog}
          changeGymLog={changeGymLog}
        />
      ))}
    </div>
  );
}

function ExerciseLibrary({ gymLogUrl }: {
  gymLogUrl: AutomergeUrl;
}) {
  const [gymLog, changeGymLog] = useDocument<GymLog>(gymLogUrl);
  const [isOpen, setIsOpen] = React.useState(false);

  if (!gymLog) {
    return null;
  }

  const exerciseCount = Object.keys(gymLog.exerciseLibrary).length;

  return (
    <div className="container">
      <h3 className="container-header">Exercise Library</h3>

      {exerciseCount > 0 && (
        <details
          className="content-details"
          open={isOpen}
          onToggle={(e) => setIsOpen((e.target as HTMLDetailsElement).open)}
        >
          <summary>{exerciseCount} exercises</summary>
          {isOpen && (
            <ExerciseList
              gymLog={gymLog}
              changeGymLog={changeGymLog}
            />
          )}
        </details>
      )}
    </div>
  );
}

function ExerciseList({ gymLog, changeGymLog }: {
  gymLog: GymLog;
  changeGymLog: (fn: (d: GymLog) => void) => void;
}) {
  const [exercisesInUse, setExercisesInUse] = React.useState<Set<string>>(new Set());
  const [sessions, setSessions] = React.useState<Session[]>([]);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    let cancelled = false;

    const loadData = async () => {
      const inUse = new Set<string>();
      const loadedSessions: Session[] = [];

      // Load all sessions
      await Promise.all(
        gymLog.completedSessions.map(async (url) => {
          try {
            const handle = await repo.find<Session>(url);
            const doc = await handle.doc();
            if (doc && !cancelled) {
              loadedSessions.push(doc);
              doc.exercises.forEach((ex) => inUse.add(ex.name));
            }
          } catch (e) {
            console.error(`Failed to load session ${url}:`, e);
          }
        })
      );

      // Load all templates (just for usage check)
      await Promise.all(
        gymLog.sessionTemplates.map(async (url) => {
          try {
            const handle = await repo.find<SessionTemplate>(url);
            const doc = await handle.doc();
            if (doc && !cancelled) {
              doc.exercises.forEach((ex) => inUse.add(ex.name));
            }
          } catch (e) {
            console.error(`Failed to load template ${url}:`, e);
          }
        })
      );

      if (!cancelled) {
        setSessions(loadedSessions);
        setExercisesInUse(inUse);
        setLoading(false);
      }
    };

    loadData();

    return () => {
      cancelled = true;
    };
  }, [gymLog.completedSessions, gymLog.sessionTemplates, repo]);

  const sortedExercises = Object.entries(gymLog.exerciseLibrary).sort(
    ([nameA], [nameB]) => nameA.localeCompare(nameB)
  );

  if (loading) {
    return <div className="content-list">Loading...</div>;
  }

  return (
    <div className="content-list">
      {sortedExercises.map(([name, exerciseDoc]) => (
        <ExerciseListElement
          key={name}
          exerciseDoc={exerciseDoc}
          changeGymLog={changeGymLog}
          isInUse={exercisesInUse.has(name)}
          sessions={sessions}
        />
      ))}
    </div>
  );
}

function ExerciseListElement({
  exerciseDoc,
  changeGymLog,
  isInUse,
  sessions,
}: {
  exerciseDoc: ExerciseDocument;
  changeGymLog: (fn: (d: GymLog) => void) => void;
  isInUse: boolean;
  sessions: Session[]
}) {
  const handleEdit = () => {
    changeGymLog((d: GymLog) => {
      d.editingExerciseName = exerciseDoc.name;
    });
  };

  const handleRemove = () => {
    changeGymLog((d: GymLog) => {
      delete d.exerciseLibrary[exerciseDoc.name];
    });
  };

  return (
    <div className="list-item list-item--compact">
      <div className="item-header-wrapper">
        <div className="item-header">
          <ExercisePrimaryInfo exerciseDoc={exerciseDoc} />
        </div>
      </div>

      <div className="compact-button-row">
        <button
          className="compact-btn btn-colors-subtle"
          title="Edit exercise"
          onClick={handleEdit}
        >
          ✏️
        </button>
        {!isInUse && (
          <button
            className="compact-btn close-btn"
            title="Remove exercise"
            onClick={handleRemove}
          >
            ✘
          </button>
        )}
      </div>

      <ExerciseSecondaryInfo exerciseDoc={exerciseDoc} sessions={sessions} />
    </div>
  );
}

function ExercisePrimaryInfo({ exerciseDoc }: {
  exerciseDoc: ExerciseDocument;
}) {
  // Adjust based on your renderExercisePrimaryInfo implementation
  return (
    <div className="exercise-primary-info">
      <span className='exercise-name-compact'>
        {exerciseDoc.name}
      </span>
    </div>
  );
}

function mergeExerciseMetaData(src: ExerciseDocument, dst: ExerciseDocument, userId: string) {
  // Merge notes (if both exist, combine them)
  if (dst.notes.trim()) {
    if (dst.notes.trim()) {
      dst.notes = `${dst.notes}\n\n--- Merged from "${src.name}" ---\n${dst.notes}`;
    } else {
      dst.notes = dst.notes;
    }
  }

  dst.tags = unique([...dst.tags, ...dst.tags]).sort();
  dst.aliases = unique([...src.aliases, ...dst.aliases]).sort();

  // Update metadata
  dst.lastEditedAt = new Date().toISOString();
  dst.lastEditedBy = userId;

  console.log(`Merged "${src.name}" into existing "${dst.name}"`);
}

async function renameExercise(
  gymLog: GymLog,
  changeGymLog: (fn: (d: GymLog) => void) => void,
  repo: Repo,
  oldName: string,
  newName: string,
  allowMerge: boolean
) {
  if (!oldName.trim() || !newName.trim()) {
    console.error('Exercise names cannot be empty');
    return;
  }

  if (oldName === newName) {
    return; // Nothing to do
  }

  if (!gymLog.exerciseLibrary[oldName]) {
    console.error(`Exercise "${oldName}" does not exist`);
    return;
  }

  // Check if target exercise already exists - offer merge
  let isMergeOperation = false;
  if (gymLog.exerciseLibrary[newName]) {
    if (!allowMerge) {
      alert(`Exercise ${newName} already exists.`);
      return;
    }

    isMergeOperation = true;
  }

  // 1. First, collect all document handles
  const sessionHandles: DocHandle<Session>[] = [];
  const templateHandles: DocHandle<SessionTemplate>[] = [];

  const loadResults = await Promise.allSettled([
    ...gymLog.completedSessions.map(async (sessionUrl) => {
      const handle = await repo.find<Session>(sessionUrl);
      sessionHandles.push(handle);
      return handle;
    }),

    ...gymLog.sessionTemplates.map(async (templateUrl) => {
      const handle = await repo.find<SessionTemplate>(templateUrl);
      templateHandles.push(handle);
      return handle;
    }),
  ]);

  // Check for any loading failures
  const failures = loadResults.filter((result) => result.status === 'rejected');
  if (failures.length > 0) {
    console.warn(`Failed to load ${failures.length} documents for rename operation`);
    if (
      !confirm(
        `Failed to load ${failures.length} documents, those will not be included in rename operations. Do you still want to continue?`
      )
    ) {
      return;
    }
  }

  // 2. Apply all changes
  changeGymLog((d: GymLog) => {
    if (isMergeOperation) {
      mergeExerciseMetaData(
        d.exerciseLibrary[oldName],
        d.exerciseLibrary[newName],
        gymLog.userId
      );
    } else {
      // Regular rename operation
      d.exerciseLibrary[newName] = JSON.parse(JSON.stringify(d.exerciseLibrary[oldName]));
      d.exerciseLibrary[newName].name = newName;
      d.exerciseLibrary[newName].lastEditedAt = new Date().toISOString();
      d.exerciseLibrary[newName].lastEditedBy = gymLog.userId;

      console.log(`Renamed "${oldName}" to "${newName}"`);
    }

    // Remove the old exercise
    delete d.exerciseLibrary[oldName];
    d.editingExerciseName = newName;
  });

  // Update all sessions
  sessionHandles.forEach((sessionHandle) => {
    sessionHandle.change((d: Session) => {
      d.exercises.forEach((exercise) => {
        if (exercise.name === oldName) {
          exercise.name = newName;
        }
      });
    });
  });

  // Update all templates
  templateHandles.forEach((templateHandle) => {
    templateHandle.change((d: SessionTemplate) => {
      d.exercises.forEach((exercise) => {
        if (exercise.name === oldName) {
          exercise.name = newName;
        }
      });
    });
  });

  console.log(`Successfully renamed exercise "${oldName}" to "${newName}"`);
}

async function aliasExercise(
  gymLog: GymLog,
  changeGymLog: (fn: (d: GymLog) => void) => void,
  sourceExerciseName: string,
  targetExerciseName: string
) {
  const sourceExercise = gymLog.exerciseLibrary[sourceExerciseName];
  const targetExercise = gymLog.exerciseLibrary[targetExerciseName];

  if (!sourceExercise || !targetExercise) {
    console.error('Source or target exercise not found');
    return;
  }

  changeGymLog((d: GymLog) => {
    // Add source exercise name as alias to target exercise
    targetExercise.aliases.push(sourceExercise.name);
    mergeExerciseMetaData(sourceExercise, targetExercise, gymLog.userId);
    // Remove the source exercise
    delete d.exerciseLibrary[sourceExerciseName];

    if (d.editingExerciseName === sourceExerciseName) {
      d.editingExerciseName = targetExerciseName;
    }
  });

  console.log(`Successfully merged "${sourceExerciseName}" as alias of "${targetExerciseName}"`);
}

function ExerciseDocumentEditor({ gymLogUrl }: { gymLogUrl: AutomergeUrl; }) {
  const [gymLog, changeGymLog] = useDocument<GymLog>(gymLogUrl);
  const [nameInputValue, setNameInputValue] = React.useState('');
  const [isRenaming, setIsRenaming] = React.useState(false);
  const notesTextareaRef = React.useRef<HTMLTextAreaElement>(null);

  const exerciseName = gymLog?.editingExerciseName;

  // Initialize name input when exercise changes
  React.useEffect(() => {
    if (exerciseName) {
      setNameInputValue(exerciseName);
    }
  }, [exerciseName]);

  if (!gymLog || !exerciseName) {
    return null;
  }

  const exercise = gymLog.exerciseLibrary[exerciseName];

  // Compute button states
  const newName = nameInputValue.trim();
  const hasChanged = newName !== exerciseName;
  const targetExists = newName in gymLog.exerciseLibrary;
  const isEmpty = !newName;

  const renameDisabled = isRenaming || !hasChanged || isEmpty || targetExists;
  const mergeDisabled = isRenaming || !(targetExists && hasChanged);
  const aliasDisabled = isRenaming || !(targetExists && hasChanged);

  const handleRename = async (allowMerge: boolean) => {
    if (!newName || newName === exerciseName) return;

    setIsRenaming(true);
    try {
      await renameExercise(gymLog, changeGymLog, repo, exerciseName, newName, allowMerge);
    } finally {
      setIsRenaming(false);
    }
  };

  const handleNotesBlur = () => {
    const notesValue = notesTextareaRef.current?.value ?? '';
    changeGymLog((d: GymLog) => {
      const ex = d.exerciseLibrary[exerciseName];
      ex.notes = notesValue;
      ex.lastEditedAt = new Date().toISOString();
      ex.lastEditedBy = gymLog.userId;
    });
  };

  const handleNotesInput = () => {
    const textarea = notesTextareaRef.current;
    if (textarea) {
      textarea.style.height = 'auto';
      textarea.style.height = textarea.scrollHeight + 'px';
    }
  };

  const handleDone = () => {
    changeGymLog((d: GymLog) => {
      d.editingExerciseName = null;
    });
  };

  return (<div>
    {/* Exercise Name Row */}
    <div className="form-row">
      <label className="container-header">Exercise: </label>
      <input
        type="text"
        value={nameInputValue}
        onChange={(e) => setNameInputValue(e.target.value)}
      />
      <button
        className="btn-colors-subtle"
        disabled={renameDisabled}
        onClick={() => handleRename(false)}
      >
        Rename
      </button>
      <button
        className="btn-colors-subtle"
        disabled={mergeDisabled}
        onClick={() => handleRename(true)}
      >
        Merge
      </button>
      <button
        className="btn-colors-subtle"
        disabled={aliasDisabled}
        onClick={() => aliasExercise(gymLog, changeGymLog, exerciseName, newName)}
      >
        Alias
      </button>
    </div>

    {/* Exercise Meta Data */}
    <div className="info-container">
      <span className="info-item">
        Created: {new Date(exercise.createdAt).toLocaleString()}
      </span>
      <span className="info-item">
        Created by: {exercise.createdBy}
      </span>
      {exercise.lastEditedAt !== exercise.createdAt && (
        <span className="info-item">
          Last edited: {new Date(exercise.lastEditedAt).toLocaleString()}
        </span>
      )}
      {exercise.lastEditedBy !== exercise.createdBy && (
        <span className="info-item">
          Last edited by: {exercise.lastEditedBy}
        </span>
      )}
    </div>

    {/* Notes Section */}
    <div className="form-section">
      <label className="field-label" htmlFor="exercise-notes-input">
        Notes
      </label>
      <textarea
        ref={notesTextareaRef}
        id="exercise-notes-input"
        className="notes-textarea"
        defaultValue={exercise.notes || ''}
        placeholder="Add exercise notes, instructions, or tips..."
        rows={4}
        onInput={handleNotesInput}
        onBlur={handleNotesBlur}
      />
    </div>

    {/* Tags Section */}
    <div className="form-section">
      <label className="field-label">Tags</label>
      <TagsEditor
        exercise={exercise}
        onChange={(updateFn) => {
          changeGymLog((d: GymLog) => {
            updateFn(d.exerciseLibrary[exerciseName]);
            d.exerciseLibrary[exerciseName].lastEditedAt = new Date().toISOString();
            d.exerciseLibrary[exerciseName].lastEditedBy = gymLog.userId;
          });
        }}
        userId={gymLog.userId}
      />
    </div>

    {/* Done Button */}
    <div className="form-row">
      <button className="ok-btn" onClick={handleDone}>
        Done
      </button>
    </div>
  </div>
  );
}

interface ExerciseNameInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  value?: string;
  gymLogUrl: AutomergeUrl;
}

const ExerciseNameInput = React.forwardRef<HTMLInputElement, ExerciseNameInputProps>(
  function ExerciseNameInput({ value, gymLogUrl, ...rest }, ref) {
    const [gymLog] = useDocument<GymLog>(gymLogUrl);

    const exerciseNames = gymLog
      ? Object.keys(gymLog.exerciseLibrary).sort((a, b) => a.localeCompare(b))
      : [];

    return (
      <>
        <input
          ref={ref} // <-- Forward the ref to the input
          type="text"
          className="exercise-name-input"
          placeholder="Exercise Name..."
          list="exercise-suggestions"
          defaultValue={value}
          {...rest}
        />
        <datalist id="exercise-suggestions">
          {exerciseNames.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      </>
    );
  }
);


function getOrCreateExercise_(
  exerciseName: string,
  existingExercises: Record<string, ExerciseDocument>,
  userId: string,
  changeGymLog: (fn: (d: GymLog) => void) => void): string | null {
  if (!exerciseName.trim()) {
    alert('Exercise name cannot be empty.');
    return null;
  }

  // Check if exercise already exists as primary name or alias
  for (const exercise of Object.values(existingExercises)) {
    if (exercise.name == exerciseName || exercise.aliases.includes(exerciseName)) {
      return exercise.name;
    }
  }

  // Create new exercise inline
  const now = new Date().toISOString();
  const newExercise: ExerciseDocument = {
    name: exerciseName,
    aliases: [],
    createdAt: now,
    lastEditedAt: now,
    createdBy: userId,
    lastEditedBy: userId,
    notes: '',
    tags: [],
  };

  changeGymLog((d: GymLog) => {
    d.exerciseLibrary[exerciseName] = newExercise;
  });

  return newExercise.name;
}

function ExerciseEditor({ gymLogUrl, sessionUrl, exerciseIndex }: { gymLogUrl: AutomergeUrl, sessionUrl: AutomergeUrl, exerciseIndex: number }) {
  const [gymLog, changeGymLog] = useDocument<GymLog>(gymLogUrl);
  const [sessionDoc, changeSession] = useDocument<Session | SessionTemplate>(sessionUrl);

  if (gymLog === undefined || sessionDoc === undefined) return null;

  const exercise = sessionDoc.exercises[exerciseIndex];
  const exerciseId = "template-exercise-${exerciseIndex}"

  return (
    <div id={exerciseId} className="template-exercise">
      <div className="form-row">
        <label>Exercise Name:</label>
        <ExerciseNameInput value={sessionDoc.exercises[exerciseIndex].name} gymLogUrl={gymLogUrl} onBlur={(e) => {
          changeSession((session: Session | SessionTemplate) => {
            const exerciseName = getOrCreateExercise_(e.target.value, gymLog.exerciseLibrary, gymLog.userId, changeGymLog);
            if (exerciseName) {
              session.exercises[exerciseIndex].name = exerciseName;
            }
          });
        }} />

        <div className="compact-button-row">
          <button title="Remove Exercise" className='compact-btn close-btn' onClick={(_) => {
            changeSession((d) => {
              d.exercises.splice(exerciseIndex, 1);
            })
          }}>✘</button>
          <div className="compact-btn btn-colors-subtle drag-handle" title="Drag to reorder">⋮</div>
        </div>
      </div>

      <details className="content-details" open={true}>
        <summary>{`${exercise.sets.length} Sets`}</summary>
        <div className="content-list" id={`${exerciseIndex}-sets`}>
          {
            exercise.sets.map((_, setIndex) => {
              return <SetItem key={setIndex} sessionUrl={sessionUrl} userId={gymLog.userId} exerciseIndex={exerciseIndex} setIndex={setIndex} />
            })
          }
        </div>

        <button style={{ marginTop: "5px" }} onClick={
          () => changeSession((d) => {
            d.exercises[exerciseIndex].sets.push({});
          })
        }>Add Set</button>
      </details>
    </div>
  )
}

function SetItem({ sessionUrl, userId, exerciseIndex, setIndex }: { sessionUrl: AutomergeUrl, userId: string, exerciseIndex: number, setIndex: number }) {

  const editorMode = useEditorMode();
  const [isEditing, setIsEditing] = React.useState(false);
  const [sessionDoc, changeSession] = useDocument<Session | SessionTemplate>(sessionUrl);

  if (!sessionDoc) return null;

  const set = sessionDoc.exercises[exerciseIndex].sets[setIndex];
  const setIsEmpty = (!set.weight_kg && !set.reps && !set.duration_seconds && !set.distance_m);

  if (isEditing || setIsEmpty || (editorMode == 'session' && set.loggedBy == undefined)) {
    return (
      <SetEditor
        sessionUrl={sessionUrl}
        exerciseIndex={exerciseIndex}
        setIndex={setIndex}
        userId={userId}
        onDone={() => setIsEditing(false)}
      />
    );
  }

  return (
    <div className="set-summary set-summary--completed">
      <div className="set-summary-text set-summary-text--completed">{formatExerciseSet(set) || 'Empty set'}</div>

      {editorMode == 'session' && isSession(sessionDoc) &&
        <div className='set-meta-info'>{
          `${sessionDoc.participants[set.performedBy!]?.displayName || 'Unknown User'} @ ${new Date(set.loggedAt!).toLocaleTimeString()}`
        }</div>
      }

      {set.notes && set.notes.trim() &&
        <div className="set-meta-info">{`📝 ${set.notes}`}</div>}
      <div className="compact-button-row">
        <button
          className="compact-btn btn-colors-subtle"
          title="Edit set"
          onClick={() => setIsEditing(true)}
        >
          ✏️
        </button>
        <button
          className='compact-btn close-btn'
          title="Remove set"
          onClick={(_) => {
            changeSession((d) => {
              d.exercises[exerciseIndex].sets.splice(setIndex, 1);
            })
          }}>
          ✘
        </button>
        {/* <div className='compact-btn btn-colors-subtle drag-handle' title='Drag to reorder'>⋮</div> */}
      </div>
    </div >
  )
}

function SetEditor({ sessionUrl, userId, exerciseIndex, setIndex, onDone }: {
  sessionUrl: AutomergeUrl;
  userId: string;
  setIndex: number;
  exerciseIndex: number;
  onDone?: () => void;
}) {

  const editorMode = useEditorMode();
  const [sessionDoc, changeSession] = useDocument<Session | SessionTemplate>(sessionUrl);

  if (sessionDoc === undefined) return null;

  let set = sessionDoc.exercises[exerciseIndex].sets[setIndex];


  // Form state - initialized from the existing set
  const [weight, setWeight] = React.useState(set.weight_kg ? convertKgToDisplayUnit(set.weight_kg, set.weightDisplayUnit || 'kg') : 0);
  const [weightUnit, setWeightUnit] = React.useState(set.weightDisplayUnit || 'kg');
  const [reps, setReps] = React.useState(set.reps || 0);
  const [duration, setDuration] = React.useState(set.duration_seconds ? convertSecondsToDisplayUnit(set.duration_seconds, set.durationDisplayUnit || 'm') : 0);
  const [durationUnit, setDurationUnit] = React.useState(set.durationDisplayUnit || 'm');
  const [distance, setDistance] = React.useState(set.distance_m ? convertMToDisplayUnit(set.distance_m, set.distanceDisplayUnit || 'km') : 0);
  const [distanceUnit, setDistanceUnit] = React.useState(set.distanceDisplayUnit || 'km');
  const [notes, setNotes] = React.useState(set.notes || '');
  const [performedBy, setPerformedBy] = React.useState(set.performedBy || userId);


  const handleSave = () => {
    const weightKg = weight ? convertWeightToKg(weight, weightUnit) : undefined;
    const durationSeconds = duration ? convertDurationToSeconds(duration, durationUnit) : undefined;
    const distanceKm = distance ? convertDistanceToM(distance, distanceUnit) : undefined;

    if (!weightKg && !reps && !durationSeconds && !distanceKm) {
      alert('Enter at least weight, reps, duration, or distance!');
      return;
    }

    changeSession((d) => {
      const originalSet = d.exercises[exerciseIndex].sets[setIndex];

      const editedSet: ExerciseSet = {};

      // Only add logging metadata for actual sessions, not templates
      if (editorMode === 'session') {
        editedSet.performedBy = performedBy;
        editedSet.loggedAt = originalSet.loggedAt || new Date().toISOString();
        editedSet.loggedBy = originalSet.loggedBy || userId;
      }

      if (weightKg) {
        editedSet.weight_kg = weightKg;
        editedSet.weightDisplayUnit = weightUnit;
      }
      if (reps) {
        editedSet.reps = reps;
      }
      if (durationSeconds) {
        editedSet.duration_seconds = durationSeconds;
        editedSet.durationDisplayUnit = durationUnit;
      }
      if (distanceKm) {
        editedSet.distance_m = distanceKm;
        editedSet.distanceDisplayUnit = distanceUnit;
      }
      if (notes) {
        editedSet.notes = notes;
      }

      d.exercises[exerciseIndex].sets[setIndex] = editedSet;
    });

    onDone?.();
  };

  return (
    <div className="container">
      <div className="set-input-row">
        <InputGroup label="🏋️">
          <input
            type="number"
            step="0.5"
            className="set-input-field set-input-field--weight"
            value={weight}
            onChange={(e) => setWeight(parseFloat(e.target.value) || 0)}
          />
          <select
            className="set-input-select"
            value={weightUnit}
            onChange={(e) => setWeightUnit(e.target.value)}
          >
            <option value="kg">kg</option>
            <option value="lb">lb</option>
          </select>
        </InputGroup>

        <InputGroup label=" x ">
          <input
            type="number"
            className="set-input-field set-input-field--reps"
            value={reps}
            onChange={(e) => setReps(parseInt(e.target.value) || 0)}
          />
        </InputGroup>

        <InputGroup label="⏱️">
          <input
            type="number"
            className="set-input-field set-input-field--duration"
            value={duration}
            onChange={(e) => setDuration(parseFloat(e.target.value) || 0)}
          />
          <select
            className="set-input-select"
            value={durationUnit}
            onChange={(e) => setDurationUnit(e.target.value)}
          >
            <option value="s">s</option>
            <option value="m">m</option>
            <option value="h">h</option>
          </select>
        </InputGroup>

        <InputGroup label="📏">
          <input
            type="number"
            step="0.1"
            className="set-input-field set-input-field--distance"
            value={distance}
            onChange={(e) => setDistance(parseFloat(e.target.value) || 0)}
          />
          <select
            className="set-input-select"
            value={distanceUnit}
            onChange={(e) => setDistanceUnit(e.target.value)}
          >
            <option value="km">km</option>
            <option value="mi">mi</option>
            <option value="m">m</option>
          </select>
        </InputGroup>
      </div>

      <div className="set-input-row">
        <InputGroup label="📝">
          <input
            type="text"
            className="set-input-field set-input-field--notes"
            placeholder="Optional notes..."
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </InputGroup>
      </div>

      {isSession(sessionDoc) && Object.keys(sessionDoc.participants).length > 1 && (
        <InputGroup label="Performed by:">
          <select
            className="set-input-select"
            value={performedBy}
            onChange={(e) => setPerformedBy(e.target.value)}
          >
            {Object.entries(sessionDoc.participants)
              .filter(([_, info]) => info.leftAt === null)
              .map(([odId, info]) => (
                <option key={odId} value={odId}>{info.displayName}</option>
              ))}
          </select>
        </InputGroup>
      )}

      <div className="compact-button-row">
        <button className="compact-btn ok-btn" onClick={handleSave}>✓</button>
        <button
          className='compact-btn close-btn'
          title="Remove set"
          onClick={(_) => {
            changeSession((d) => {
              d.exercises[exerciseIndex].sets.splice(setIndex, 1);
            })
          }}>
          ✘
        </button>
      </div>
    </div>
  )
}

// Simple helper component
function InputGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="set-input-group">
      <label className="set-input-label">{label}</label>
      {children}
    </div>
  );
}

function ParticipantsList({ participants }: {
  participants: Record<string, ParticipantInfo>;
}) {
  const participantsText = Object.entries(participants)
    .map(([_, info]) => `${info.displayName}${isActive(info) ? '' : ' (left)'}`)
    .join(', ');

  return (
    <span className="session-participants-info">
      👥 {participantsText || 'None'}
    </span>
  );
}

function ExerciseSecondaryInfo({ exerciseDoc, sessions }: {
  exerciseDoc: ExerciseDocument;
  sessions: Session[];
}) {
  // Find the most recent performance of this exercise
  let lastPerformance: { date: Date; set: ExerciseSet; session: Session } | null = null;

  for (const session of sessions) {
    const sessionDate = new Date(session.startedAt);

    for (const ex of session.exercises) {
      if (ex.name === exerciseDoc.name && ex.sets.length > 0) {
        const lastSet = ex.sets
          .filter((set) => set.weight_kg || set.reps || set.duration_seconds)
          .pop();

        if (lastSet && (!lastPerformance || sessionDate > lastPerformance.date)) {
          lastPerformance = { date: sessionDate, set: lastSet, session };
        }
      }
    }
  }

  // Count total sessions using this exercise
  const totalSessions = sessions.filter((session) =>
    session.exercises.some((ex) => ex.name === exerciseDoc.name)
  ).length;

  return (
    <div className="exercise-info-compact">
      <div className="exercise-secondary-info">
        {/* Last performance time */}
        {lastPerformance && (
          <>
            <span className="exercise-secondary-info-item">
              📅 {formatTimeAgo(lastPerformance.date)}
            </span>
            <span className="exercise-secondary-info-item">
              🏋️ {formatExerciseSet(lastPerformance.set) || 'No data'}
            </span>
          </>
        )}

        {/* Usage stats */}
        {totalSessions > 0 && (
          <span className="exercise-secondary-info-item">
            📊 {totalSessions} sessions
          </span>
        )}

        {/* Tags */}
        {exerciseDoc.tags && exerciseDoc.tags.length > 0 && (
          <span className="exercise-secondary-info-item">
            🏷️{' '}
            {exerciseDoc.tags.length > 2
              ? `${exerciseDoc.tags.slice(0, 2).join(', ')}...`
              : exerciseDoc.tags.join(', ')}
          </span>
        )}

        {/* Aliases */}
        {exerciseDoc.aliases && exerciseDoc.aliases.length > 0 && (
          <span
            className="exercise-secondary-info-item"
            title={`Aliases: ${exerciseDoc.aliases.join(', ')}`}
          >
            🔗{' '}
            {exerciseDoc.aliases.length > 2
              ? `${exerciseDoc.aliases.slice(0, 2).join(', ')}...`
              : exerciseDoc.aliases.join(', ')}
          </span>
        )}
      </div>

      {/* Notes */}
      {exerciseDoc.notes?.trim() && (
        <div className="exercise-notes-compact">{exerciseDoc.notes}</div>
      )}
    </div>
  );
}

function TagsEditor({ exercise, onChange, userId }: {
  exercise: ExerciseDocument;
  onChange: (updateFn: (doc: ExerciseDocument) => void) => void;
  userId: string;
}) {
  const SUGGESTED_TAGS = ['cardio', 'strength'];
  const [newTagValue, setNewTagValue] = React.useState('');

  const handleRemoveTag = (tagToRemove: string) => {
    onChange((d: ExerciseDocument) => {
      d.tags = d.tags.filter((t) => t !== tagToRemove);
    });
  };

  const handleAddTag = () => {
    const newTag = newTagValue.trim();
    if (newTag && !exercise.tags.includes(newTag)) {
      onChange((d: ExerciseDocument) => {
        d.tags.push(newTag);
        d.lastEditedAt = new Date().toISOString();
        d.lastEditedBy = userId;
      });
      setNewTagValue('');
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleAddTag();
    }
  };

  const handleSuggestedTagClick = (tag: string) => {
    if (!exercise.tags.includes(tag)) {
      onChange((d: ExerciseDocument) => {
        d.tags.push(tag);
        d.lastEditedAt = new Date().toISOString();
        d.lastEditedBy = userId;
      });
    }
  };

  return (
    <div>
      {/* Existing Tags */}
      <div className="tags-container">
        {exercise.tags.map((tag) => (
          <div key={tag} className="tag" data-tag={tag}>
            <span className="tag-label">{tag}</span>
            <button
              className="btn-remove-tag"
              aria-label={`Remove ${tag} tag`}
              onClick={() => handleRemoveTag(tag)}
            >
              x
            </button>
          </div>
        ))}
      </div>

      {/* Suggested Tags */}
      <div className="suggested-tags-container">
        {SUGGESTED_TAGS.filter(tag => !exercise.tags.includes(tag)).map(tag => (
          <button
            key={tag}
            className="btn-subtle btn-colors-subtle suggested-tag"
            data-tag={tag}
            onClick={() => handleSuggestedTagClick(tag)}
          >
            + {tag}
          </button>
        ))}
      </div>

      {/* Add New Tag */}
      <div className="form-row">
        <input
          type="text"
          className="exercise-name-input"
          placeholder="New Tag..."
          value={newTagValue}
          onChange={(e) => setNewTagValue(e.target.value)}
          onKeyDown={handleKeyDown}
        />
        <button
          className="ok-btn"
          onClick={handleAddTag}
          disabled={!newTagValue.trim() || exercise.tags.includes(newTagValue.trim())}
        >
          Add Tag
        </button>
      </div>
    </div>
  );
}

function ExerciseDisplay({ exercise, doc }: {
  exercise: Exercise;
  doc: Session | SessionTemplate;
}) {
  return (
    <div className="exercise">
      <h3 className="container-header">{exercise.name}</h3>
      {isSession(doc)
        ? exercise.sets.map((set, index) => (
          <CompletedSet key={index} set={set} session={doc} />
        ))
        : exercise.sets.map((set, index) => (
          <PlannedSet key={index} set={set} index={index} />
        ))
      }
    </div>
  );
}

function CompletedSet({ set, session }: {
  set: ExerciseSet;
  session: Session;
}) {
  const setInfo = formatExerciseSet(set);
  const performedByName = session.participants[set.performedBy!]?.displayName || 'Unknown User';
  const loggedByName = set.loggedBy
    ? session.participants[set.loggedBy]?.displayName || 'Unknown User'
    : performedByName;

  const performedInfo = performedByName !== loggedByName ? ` (logged by ${loggedByName})` : '';
  const loggedTime = new Date(set.loggedAt!).toLocaleTimeString();

  return (
    <div className="set-summary set-summary--completed">
      <span className="set-summary-text set-summary-text--completed">
        {setInfo}{performedInfo}
      </span>
      <div className="set-meta-info">
        {performedByName} @ {loggedTime}
      </div>
      {set.notes?.trim() && (
        <div className="set-notes-preview">{set.notes}</div>
      )}
    </div>
  );
}

function PlannedSet({ set, index }: {
  set: ExerciseSet;
  index: number;
}) {
  const plannedInfo = formatPlannedSet(set);

  return (
    <div className="set-summary set-summary--planned">
      <span className="set-summary-text set-summary-text--planned">
        Set {index + 1}: {plannedInfo}
      </span>
      {set.notes?.trim() && (
        <div className="set-notes-preview">{set.notes}</div>
      )}
    </div>
  );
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

async function serialize_(
  gymLogUrl: AutomergeUrl,
  gymLog: GymLog,
  repo: Repo,
): Promise<string> {
  const debugInfo: any = {};

  debugInfo.mainDocument = gymLog;
  debugInfo.mainDocumentUrl = gymLogUrl;

  // Fetch all completed sessions
  const sessionEntries = await Promise.all(
    gymLog.completedSessions.map(async (url) => {
      try {
        const handle = await repo.find<Session>(url);
        const doc = await handle.doc();
        return [url, doc] as const;
      } catch (e) {
        console.error(`Failed to load session ${url}:`, e);
        return [url, null] as const;
      }
    })
  );
  debugInfo.completedSessions = Object.fromEntries(sessionEntries);

  // Fetch all session templates
  const templateEntries = await Promise.all(
    gymLog.sessionTemplates.map(async (url) => {
      try {
        const handle = await repo.find<SessionTemplate>(url);
        const doc = await handle.doc();
        return [url, doc] as const;
      } catch (e) {
        console.error(`Failed to load template ${url}:`, e);
        return [url, null] as const;
      }
    })
  );
  debugInfo.sessionTemplates = Object.fromEntries(templateEntries);

  // Fetch active session
  if (gymLog.activeSessionUrl) {
    try {
      const handle = await repo.find<Session>(gymLog.activeSessionUrl);
      const doc = await handle.doc();
      debugInfo.activeSession = { url: gymLog.activeSessionUrl, value: doc };
    } catch (e) {
      console.error('Failed to load active session:', e);
      debugInfo.activeSession = { url: gymLog.activeSessionUrl, value: null };
    }
  } else {
    debugInfo.activeSession = null;
  }

  // Fetch editing doc
  if (gymLog.editingDocUrl) {
    try {
      const handle = await repo.find<Session | SessionTemplate>(gymLog.editingDocUrl);
      const doc = await handle.doc();
      debugInfo.editingDoc = { url: gymLog.editingDocUrl, value: doc };
    } catch (e) {
      console.error(`Failed to load editing doc ${gymLog.editingDocUrl}:`, e);
      debugInfo.editingDoc = { url: gymLog.editingDocUrl, value: null };
    }
  } else {
    debugInfo.editingDoc = null;
  }

  return JSON.stringify(debugInfo, null, 2);
}

function createAndEditTemplate_(gymLog: GymLog, changeGymLog: (fn: (d: GymLog) => void) => void) {
  const now = new Date().toISOString();
  const templateHandle = repo.create<SessionTemplate>({
    name: '',
    exercises: [],
    createdBy: gymLog.userId,
    createdAt: now,
    lastEditedAt: now,
    lastEditedBy: gymLog.userId,
  });

  changeGymLog((d: GymLog) => {
    d.sessionTemplates.push(templateHandle!.url);
    d.editingDocUrl = templateHandle!.url;
  });
}

function SessionInfo({ session }: { session: Session; }) {
  // Convert your renderSessionInfo logic here
  const startedAt = new Date(session.startedAt);

  return (
    <div className="info-container">

      <span className="session-time-info">
        {`📅 ${startedAt.toLocaleString()} `}
      </span>

      {session.template && (
        <TemplateNameDisplay templateUrl={session.template} />
      )}
      <ParticipantsList participants={session.participants} />
    </div>
  );
}

function TemplateNameDisplay({ templateUrl }: {
  templateUrl: AutomergeUrl;
}) {
  const [template] = useDocument<SessionTemplate>(templateUrl);

  const templateName = template ? template.name : '[Removed]';

  return (
    <span className="session-template-info">
      📋 {templateName}
    </span>
  );
}

function ExerciseDetails({ session }: {
  session: Session | SessionTemplate;
}) {
  const [isOpen, setIsOpen] = React.useState(false);

  const exerciseCount = session.exercises.length;

  return (
    <details
      className="content-details"
      open={isOpen}
      onToggle={(e) => setIsOpen((e.target as HTMLDetailsElement).open)}
    >
      <summary>{exerciseCount} Exercises</summary>
      {isOpen && (
        <div className="content-list">
          {session.exercises.map((exercise, index) => (
            <ExerciseDisplay
              key={exercise.name || index}
              exercise={exercise}
              doc={session}
            />
          ))}
        </div>
      )}
    </details>
  );
}

function SessionListElement({
  sessionUrl,
  changeGymLog,
}: {
  sessionUrl: AutomergeUrl;
  changeGymLog: (fn: (d: GymLog) => void) => void;
}) {
  const [session] = useDocument<Session>(sessionUrl);

  if (!session) {
    return <div className="list-item list-item--compact">Loading...</div>;
  }

  return (
    <div className="list-item list-item--compact">
      <div className="item-header-wrapper">
        <div className="item-header">
          <SessionInfo session={session} />
        </div>
      </div>

      <div className="compact-button-row">
        <button
          className="compact-btn btn-colors-subtle"
          title="Edit"
          onClick={() => changeGymLog((d: GymLog) => {
            d.editingDocUrl = sessionUrl;
          })}
        >
          ✏️
        </button>
        <button
          className="compact-btn btn-colors-subtle"
          title="Share"
          onClick={() => copyToClipboard(sessionUrl, 'Share URL copied to clipboard', 'Copy the share URL: ')}
        >
          📤
        </button>
        <button
          className="compact-btn close-btn"
          title="Remove session"
          onClick={() => {
            changeGymLog((d: GymLog) => {
              const indexToRemove = d.completedSessions.findIndex((val) => val === sessionUrl);
              if (indexToRemove !== -1) {
                d.completedSessions.splice(indexToRemove, 1);
              }
            });
          }}
        >
          ✘
        </button>
      </div>

      <ExerciseDetails session={session} />
    </div>
  );
}

function TemplateListElement({
  templateUrl,
  gymLog,
  changeGymLog,
}: {
  templateUrl: AutomergeUrl;
  gymLog: GymLog,
  changeGymLog: (fn: (d: GymLog) => void) => void;
}) {
  const [template] = useDocument<SessionTemplate>(templateUrl);
  const [isTemplateInUse, setIsTemplateInUse] = React.useState<boolean | null>(null);

  // Check if any session uses this template
  React.useEffect(() => {
    let cancelled = false;

    const checkTemplateUsage = async () => {
      try {
        const results = await Promise.all(
          gymLog.completedSessions.map(async (sessionUrl: AutomergeUrl) => {
            try {
              const sessionHandle = await repo.find<Session>(sessionUrl);
              return sessionHandle.doc();
            } catch (e) {
              console.log(e);
              return null;
            }
          })
        );

        if (!cancelled) {
          const inUse = results.some(
            (maybeSession) => maybeSession && maybeSession.template === templateUrl
          );
          setIsTemplateInUse(inUse);
        }
      } catch (e) {
        console.error('Failed to check template usage:', e);
        if (!cancelled) {
          setIsTemplateInUse(true); // Default to not allowing removal on error
        }
      }
    };

    checkTemplateUsage();

    return () => {
      cancelled = true;
    };
  }, [gymLog.completedSessions, templateUrl, repo]);

  if (!template) {
    return <div className="list-item list-item--compact">Loading...</div>;
  }

  return (
    <div className="list-item list-item--compact">
      <div className="item-header-wrapper">
        <div className="item-header">
          <div className="item-title-text">{template.name}</div>
        </div>
      </div>

      <div className="compact-button-row">
        <button
          className="compact-btn ok-btn"
          title="Start session"
          onClick={() => startSession_(gymLog, changeGymLog, templateUrl)}
        >
          ▶
        </button>
        <button
          className="compact-btn btn-colors-subtle"
          title="Edit"
          onClick={() => changeGymLog((d: GymLog) => {
            d.editingDocUrl = templateUrl;
          })}
        >
          ✏️
        </button>
        <button
          className="compact-btn btn-colors-subtle"
          title="Share"
          onClick={() => copyToClipboard(templateUrl, 'Share URL copied to clipboard', 'Copy the share URL: ')}
        >
          📤
        </button>
        {!isTemplateInUse && (
          <button
            className="compact-btn close-btn"
            title="Remove template"
            onClick={() => changeGymLog((d: GymLog) => {
              const indexToRemove = d.sessionTemplates.findIndex((val) => val === templateUrl);
              if (indexToRemove !== -1) {
                d.sessionTemplates.splice(indexToRemove, 1);
              }
            })}
          >
            ✘
          </button>
        )}
      </div>

      <ExerciseDetails session={template} />
    </div>
  );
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

function unique<T>(array: T[]): T[] {
  return Array.from(new Set(array));
}


async function loadTemplateFromUrlPrompt_(gymLog: GymLog, changeGymLog: (fn: (d: GymLog) => void) => void) {
  const maybeUrl = promptUrlInput('Enter Plan URL', 'automerge:...');
  if (!maybeUrl) {
    return;
  }

  if (maybeUrl in gymLog.sessionTemplates) {
    console.log('Loaded template already exists');
    return;
  }

  let templateHandle;
  try {
    templateHandle = await repo.find<SessionTemplate>(maybeUrl);
  } catch (error) {
    console.error('Failed to import template:', error);
    alert('Failed to load template. Please check the URL and try again.');
    return;
  }

  const knownPrimaryExerciseNames = Object.keys(gymLog.exerciseLibrary);
  const knownExerciseAliases = Object.values(gymLog.exerciseLibrary).flatMap(
    (ex) => ex.aliases
  );
  const knownExerciseNames = new Set([...knownPrimaryExerciseNames, ...knownExerciseAliases]);

  const template = templateHandle.doc();
  const templateExerciseNames = unique(template.exercises.map((e) => e.name));

  const unknownTemplateExerciseNames = templateExerciseNames.filter(
    (name) => !knownExerciseNames.has(name)
  );

  const now = new Date().toISOString();
  changeGymLog((d: GymLog) => {
    d.sessionTemplates.push(maybeUrl);
    unknownTemplateExerciseNames.forEach((name) => {
      d.exerciseLibrary[name] = {
        name: name,
        aliases: [],
        notes: '',
        tags: [],
        createdAt: now,
        createdBy: d.userId,
        lastEditedAt: now,
        lastEditedBy: d.userId,
      };
    });
  });

  console.log(`Successfully imported template "${template.name}"`);
}

function copyToClipboard(
  data: string,
  successText: string,
  backupPrompt: string = 'Copy this: '
): void {
  navigator.clipboard
    .writeText(data)
    .then(() => {
      alert(successText);
    })
    .catch((_err: unknown) => {
      prompt(backupPrompt, data);
    });
}

function formatExerciseSet(set: ExerciseSet): string {
  // Special formatting for cardio: "distance in time"
  const isCardio = set.distance_m && set.duration_seconds && !set.weight_kg && !set.reps;

  if (isCardio) {
    const displayDistance = convertMToDisplayUnit(set.distance_m!, set.distanceDisplayUnit!);
    const distanceStr = `${displayDistance.toFixed(1)}${set.distanceDisplayUnit}`;
    const timeStr = formatDuration(set.duration_seconds!, set.durationDisplayUnit);
    return `${distanceStr} in ${timeStr}`;
  }

  // Standard formatting: "weight × reps × duration × distance"
  const parts: string[] = [];

  if (set.weight_kg && set.weightDisplayUnit) {
    const displayWeight = convertKgToDisplayUnit(set.weight_kg, set.weightDisplayUnit);
    parts.push(`${displayWeight.toFixed(1)}${set.weightDisplayUnit}`);
  }

  if (set.reps) {
    parts.push(`${set.reps} reps`);
  }

  if (set.duration_seconds) {
    parts.push(formatDuration(set.duration_seconds, set.durationDisplayUnit));
  }

  if (set.distance_m && set.distanceDisplayUnit) {
    const displayDistance = convertMToDisplayUnit(set.distance_m, set.distanceDisplayUnit);
    parts.push(`${displayDistance.toFixed(1)}${set.distanceDisplayUnit}`);
  }

  return parts.join(' × ');
}

function formatDistance(distance_m: number, preferredUnit?: string): string {
  if (preferredUnit && ['km', 'm', 'mi'].includes(preferredUnit)) {
    const displayDuration = convertMetersToDisplayUnit(distance_m, preferredUnit);

    // For fractional values, show with unit
    if (displayDuration < 1) {
      return `${displayDuration.toFixed(1)}${preferredUnit}`;
    }
  }

  return `${distance_m.toFixed(0)}`;
}

function formatDuration(totalSeconds: number, preferredUnit?: string): string {
  if (preferredUnit && ['s', 'm', 'h'].includes(preferredUnit)) {
    const displayDuration = convertSecondsToDisplayUnit(totalSeconds, preferredUnit);

    // For fractional values, show with unit
    if (displayDuration < 1) {
      return `${displayDuration.toFixed(1)}${preferredUnit}`;
    }
  }

  const date = new Date(totalSeconds * 1000);

  if (totalSeconds >= 3600) {
    return date.toISOString().slice(11, 19); // HH:MM:SS
  } else {
    return date.toISOString().slice(14, 19); // MM:SS
  }
}

function formatTimeAgo(date: Date): string {
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffSeconds = Math.floor(diffMs / 1000);
  const diffMinutes = Math.floor(diffSeconds / 60);
  const diffHours = Math.floor(diffMinutes / 60);
  const diffDays = Math.floor(diffHours / 24);
  const diffWeeks = Math.floor(diffDays / 7);
  const diffMonths = Math.floor(diffDays / 30);

  if (diffSeconds < 60) return 'just now';
  if (diffMinutes < 60) return `${diffMinutes}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays < 7) return `${diffDays}d ago`;
  if (diffWeeks < 4) return `${diffWeeks}w ago`;
  if (diffMonths < 12) return `${diffMonths}mo ago`;

  const diffYears = Math.floor(diffMonths / 12);
  return `${diffYears}y ago`;
}

function countBy<T, K extends string | number>(arr: T[], fn: (item: T) => K) : Record<K, number> {
  const counts: Record<string | number, number> = {};

  for (const item of arr) {
    const key = fn(item);
    counts[key] = (counts[key] || 0) + 1;
  }

  return counts;
}

function maxBy<T>(arr: T[], fn: (item: T) => number): T | undefined {
  return arr.reduce<{ item: T; score: number } | undefined>(
    (best, item) => {
      const score = fn(item);
      return (!best || score > best.score) ? { item, score } : best;
    },
    undefined
  )?.item;
}

// Exercise type detection helpers
function getExerciseType(exercise: ExerciseDocument): 'cardio' | 'strength' | 'mixed' | 'unknown' {
  const hasCardio = exercise.tags.includes('cardio');
  const hasStrength = exercise.tags.includes('strength');

  if (hasCardio && hasStrength) return 'mixed';
  if (hasCardio) return 'cardio';
  if (hasStrength) return 'strength';
  return 'unknown';
}

function isWeightBasedExercise(exerciseDoc: ExerciseDocument | undefined): boolean {
  if (!exerciseDoc) return false;
  const type = getExerciseType(exerciseDoc);
  return type === 'strength' || type === 'unknown';
}

async function performMigrations(mainDocHandle: DocHandle<GymLog>, repo: Repo): Promise<void> {
  const gymLog = mainDocHandle.doc();
  const currentVersion = gymLog.schemaVersion || 1; // Default to v1 for existing docs

  if (currentVersion === CURRENT_SCHEMA_VERSION) {
    return;
  }

  if (currentVersion > CURRENT_SCHEMA_VERSION) {
    throw new Error('Document schema is newer than app version - this might cause issues');
  }

  for (let version = currentVersion + 1; version <= CURRENT_SCHEMA_VERSION; version++) {
    if (!(version in migrationFunctionsByVersion)) {
      throw new Error(`Missing migration function to schema version ${version}`);
    }

    await migrationFunctionsByVersion[version](mainDocHandle, repo);
    console.log(`Migrated to version ${version}`);
  }

  console.log('Migration completed successfully');
}

type Migration = (mainDocHandle: DocHandle<any>, repo: Repo) => Promise<void>;

const migrationFunctionsByVersion: Record<number, Migration> = {
  2: migrateV1ToV2,
  3: migrateV2ToV3,
  4: migrateV3ToV4,
};

function isObject(value: any): value is Record<string, any> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function updateObject<T extends Record<string, any>>(original: T, updated: T): void {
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
  };
}

function sessionV1ToSessionTemplate(session: SessionV1): SessionTemplate {
  return {
    name: session.name,
    exercises: session.exercises,
    createdAt: session.startedAt,
    createdBy: session.createdBy,
    lastEditedAt: session.startedAt,
    lastEditedBy: session.createdBy,
  };
}

async function migrateV1ToV2(handle: DocHandle<GymLog>, repo: Repo) {
  const gymLog = handle.doc();

  await Promise.all([
    ...gymLog.completedSessions.map(async (sessionUrl) => {
      const sessionHandle = await repo.find<SessionV1>(sessionUrl);
      sessionHandle.change((d: any) => {
        updateObject(d, sessionV1ToCurrent(d as SessionV1));
      });
    }),

    ...gymLog.sessionTemplates.map(async (sessionUrl) => {
      const sessionHandle = await repo.find<SessionV1>(sessionUrl);
      sessionHandle.change((d: any) => {
        updateObject(d, sessionV1ToSessionTemplate(d as SessionV1));
      });
    }),
  ]);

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

function gymlogV2ToV3(gymLog: GymLogV2, exerciseLibrary: AutomergeUrl[]): GymLogV3 {
  return {
    schemaVersion: 3,
    userId: gymLog.userId,
    displayName: gymLog.displayName,
    activeSessionUrl: gymLog.currentSessionUrl,
    completedSessions: gymLog.completedSessions,
    createdAt: gymLog.createdAt,
    sessionTemplates: gymLog.sessionTemplates,
    exerciseLibrary: exerciseLibrary,
    editingDocUrl: null,
  };
}

function exerciseV2ToV3(exercise: ExerciseV2, exerciseDoc: AutomergeUrl): ExerciseV3 {
  return {
    sets: [...exercise.sets],
    notes: exercise.notes || '',
    docUrl: exerciseDoc,
  };
}

async function migrateV2ToV3(handle: DocHandle<GymLogV2>, repo: Repo) {
  const gymLog = handle.doc();

  const allUrls = [
    ...gymLog.completedSessions,
    ...gymLog.sessionTemplates,
    ...(gymLog.currentSessionUrl ? [gymLog.currentSessionUrl] : []),
  ];

  const now = new Date().toISOString();
  const exerciseDocsByName: Record<string, DocHandle<ExerciseDocumentV3>> = {};

  await Promise.all(
    allUrls.map(async (sessionUrl) => {
      try {
        const sessionHandle = await repo.find<Session | SessionTemplate>(sessionUrl);
        sessionHandle.change((session: Session | SessionTemplate) => {
          session.exercises.forEach((exercise: any) => {
            if (!(exercise.name in exerciseDocsByName)) {
              exerciseDocsByName[exercise.name] = repo.create<ExerciseDocumentV3>({
                name: exercise.name,
                createdAt: now,
                lastEditedAt: now,
                createdBy: gymLog.userId,
                lastEditedBy: gymLog.userId,
                notes: '',
                tags: [],
              });
            }
            updateObject(exercise, exerciseV2ToV3(exercise, exerciseDocsByName[exercise.name].url));
          });
        });
      } catch (error) {
        console.warn('Failed to load session:', sessionUrl, error);
      }
    })
  );

  handle.change((d: any) => {
    updateObject(
      d,
      gymlogV2ToV3(
        d,
        Object.values(exerciseDocsByName).map((handle) => handle.url)
      )
    );
  });
}

// V3 -> V4
// V3 interfaces (what we're migrating FROM)
interface GymLogV3 {
  schemaVersion: number;
  userId: string;
  displayName: string;
  activeSessionUrl: AutomergeUrl | null;
  editingDocUrl: AutomergeUrl | null;
  completedSessions: AutomergeUrl[];
  createdAt: string;
  sessionTemplates: AutomergeUrl[];
  exerciseLibrary: AutomergeUrl[]; // Array of exercise document URLs
}

interface ExerciseV3 {
  sets: ExerciseSet[];
  docUrl: AutomergeUrl; // Reference to exercise document
  notes: string;
}

interface ExerciseDocumentV3 {
  name: string;
  notes: string;
  tags: string[];
  createdAt: string;
  createdBy: string;
  lastEditedAt: string;
  lastEditedBy: string;
}

// Transformation functions
function gymlogV3ToV4(gymLog: GymLogV3, exerciseLibrary: Record<string, ExerciseDocument>): GymLog {
  return {
    schemaVersion: 4,
    userId: gymLog.userId,
    displayName: gymLog.displayName,
    activeSessionUrl: gymLog.activeSessionUrl,
    editingDocUrl: gymLog.editingDocUrl,
    completedSessions: gymLog.completedSessions,
    createdAt: gymLog.createdAt,
    sessionTemplates: gymLog.sessionTemplates,
    exerciseLibrary: exerciseLibrary,
    editingExerciseName: null,
  };
}

function exerciseV3ToV4(exercise: ExerciseV3, exerciseName: string): Exercise {
  return {
    name: exerciseName,
    sets: [...exercise.sets],
    notes: exercise.notes || '',
  };
}

async function migrateV3ToV4(handle: DocHandle<GymLogV3>, repo: Repo) {
  const gymLog = handle.doc();

  console.log(
    'Migrating V3 to V4: Converting from separate exercise documents to inline exercises'
  );

  // First, load all exercise documents and create the inline library
  const exerciseLibrary: Record<string, ExerciseDocument> = {};
  const exerciseUrlToName: Map<AutomergeUrl, string> = new Map();

  // Load all exercises and detect name conflicts
  const loadedExercises: { url: AutomergeUrl; doc: ExerciseDocument | null }[] = [];

  await Promise.all(
    gymLog.exerciseLibrary.map(async (exerciseUrl) => {
      try {
        const exerciseHandle = await repo.find<ExerciseDocument>(exerciseUrl, {
          allowableStates: ['ready', 'unavailable'],
        });

        if (exerciseHandle.isReady()) {
          const exerciseDoc = exerciseHandle.doc();
          loadedExercises.push({ url: exerciseUrl, doc: exerciseDoc });
        } else {
          // Handle unavailable exercise documents
          const fallbackDoc: ExerciseDocument = {
            name: `[Unavailable Exercise ${exerciseUrl.slice(-8)}]`,
            createdAt: new Date().toISOString(),
            lastEditedAt: new Date().toISOString(),
            createdBy: gymLog.userId,
            lastEditedBy: gymLog.userId,
            notes: 'This exercise was unavailable during migration',
            tags: ['migrated', 'unavailable'],
            aliases: [],
          };
          loadedExercises.push({ url: exerciseUrl, doc: fallbackDoc });
        }
      } catch (error) {
        console.warn('Failed to load exercise document during migration:', exerciseUrl, error);

        // Create fallback exercise for completely failed loads
        const fallbackDoc: ExerciseDocument = {
          name: `[Failed Exercise ${exerciseUrl.slice(-8)}]`,
          createdAt: new Date().toISOString(),
          lastEditedAt: new Date().toISOString(),
          createdBy: gymLog.userId,
          lastEditedBy: gymLog.userId,
          notes: 'This exercise failed to load during migration',
          tags: ['migrated', 'failed'],
          aliases: [],
        };
        loadedExercises.push({ url: exerciseUrl, doc: fallbackDoc });
      }
    })
  );

  // Group exercises by name to detect conflicts
  const exercisesByName = new Map<string, { url: AutomergeUrl; doc: ExerciseDocument }[]>();

  loadedExercises.forEach(({ url, doc }) => {
    if (!doc) return;

    const name = doc.name;
    if (!exercisesByName.has(name)) {
      exercisesByName.set(name, []);
    }
    exercisesByName.get(name)!.push({ url, doc });
  });

  // Resolve conflicts and build the exercise library
  for (const [name, exercises] of exercisesByName) {
    if (exercises.length === 1) {
      // No conflict - use the exercise as-is
      const { url, doc } = exercises[0];
      exerciseLibrary[name] = {
        ...doc,
        aliases: doc.aliases || [],
      };
      exerciseUrlToName.set(url, name);
    } else {
      // Conflict detected - merge exercises
      console.warn(
        `Name conflict detected for "${name}" (${exercises.length} exercises). Merging...`
      );

      // Choose the "primary" exercise (most recently edited, or first created)
      const sortedExercises = exercises.sort((a, b) => {
        // Prefer most recently edited
        const aTime = new Date(a.doc.lastEditedAt || a.doc.createdAt).getTime();
        const bTime = new Date(b.doc.lastEditedAt || b.doc.createdAt).getTime();
        return bTime - aTime;
      });

      const primaryExercise = sortedExercises[0];
      const otherExercises = sortedExercises.slice(1);

      // Create merged exercise
      const mergedExercise: ExerciseDocument = {
        ...primaryExercise.doc,
        aliases: primaryExercise.doc.aliases || [],
      };

      // Merge data from other exercises
      otherExercises.forEach(({ doc }) => {
        // Add notes if they don't already exist or are different
        if (doc.notes && doc.notes.trim() && doc.notes !== mergedExercise.notes) {
          if (mergedExercise.notes && mergedExercise.notes.trim()) {
            mergedExercise.notes += `\n\n--- Merged from duplicate exercise ---\n${doc.notes}`;
          } else {
            mergedExercise.notes = doc.notes;
          }
        }

        // Merge tags
        const newTags = doc.tags.filter((tag) => !mergedExercise.tags.includes(tag));
        mergedExercise.tags.push(...newTags);

        // Merge aliases
        const newAliases = (doc.aliases || []).filter(
          (alias) => !mergedExercise.aliases.includes(alias)
        );
        mergedExercise.aliases.push(...newAliases);
      });

      // Add a migration tag
      if (!mergedExercise.tags.includes('merged-during-migration')) {
        mergedExercise.tags.push('merged-during-migration');
      }

      // Update metadata
      mergedExercise.lastEditedAt = new Date().toISOString();
      mergedExercise.lastEditedBy = gymLog.userId;

      // Store the merged exercise
      exerciseLibrary[name] = mergedExercise;

      // Map ALL URLs to this name
      exercises.forEach(({ url }) => {
        exerciseUrlToName.set(url, name);
      });

      console.log(`Merged ${exercises.length} exercises with name "${name}"`);
    }
  }

  // Update all sessions and templates to use exercise names instead of URLs
  const allDocumentUrls = [
    ...gymLog.completedSessions,
    ...gymLog.sessionTemplates,
    ...(gymLog.activeSessionUrl ? [gymLog.activeSessionUrl] : []),
  ];

  await Promise.all(
    allDocumentUrls.map(async (documentUrl) => {
      try {
        const documentHandle = await repo.find<Session | SessionTemplate>(documentUrl);
        documentHandle.change((document: Session | SessionTemplate) => {
          document.exercises.forEach((exercise: any) => {
            const exerciseName = exerciseUrlToName.get(exercise.docUrl);
            if (exerciseName) {
              // Transform exercise from V3 to V4
              updateObject(exercise, exerciseV3ToV4(exercise, exerciseName));
            } else {
              console.warn('Could not find exercise name for URL:', exercise.docUrl);
              // Fallback: create exercise with URL as name
              const fallbackName = `[Unknown Exercise ${exercise.docUrl.slice(-8)}]`;
              updateObject(exercise, exerciseV3ToV4(exercise, fallbackName));

              // Add to library if not already there
              if (!exerciseLibrary[fallbackName]) {
                exerciseLibrary[fallbackName] = {
                  name: fallbackName,
                  createdAt: new Date().toISOString(),
                  lastEditedAt: new Date().toISOString(),
                  createdBy: gymLog.userId,
                  lastEditedBy: gymLog.userId,
                  notes: 'This exercise was created during migration due to missing reference',
                  tags: ['migrated', 'unknown'],
                  aliases: [],
                };
              }
            }
          });
        });
      } catch (error) {
        console.warn('Failed to update document during migration:', documentUrl, error);
      }
    })
  );

  // Finally, update the main gym log document
  handle.change((d: any) => {
    updateObject(d, gymlogV3ToV4(d as GymLogV3, exerciseLibrary));
  });

  console.log(
    `Migration V3->V4 complete. Migrated ${Object.keys(exerciseLibrary).length
    } exercises from separate documents to inline format.`
  );
}
