import * as Automerge from '@automerge/automerge';
import * as React from 'react';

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
  notes?: string;
}

function canBeLogged(set: ExerciseSet): boolean {
  return (
    (set.weight_kg !== undefined && set.weight_kg > 0) ||
    (set.reps !== undefined && set.reps > 0) ||
    (set.duration_seconds !== undefined && set.duration_seconds > 0)
  );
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

interface SetLogFormElements {
  weight: HTMLInputElement;
  weightUnit: HTMLSelectElement;
  reps: HTMLInputElement;
  duration: HTMLInputElement;
  durationUnit: HTMLSelectElement;
  notes: HTMLInputElement;
  performedBy?: HTMLSelectElement;
}

interface RenderContext {
  readonly gymLog: GymLog;
  readonly gymLogHandle: DocHandle<GymLog>;
  readonly sessionCache: Record<AutomergeUrl, DocHandle<Session>>;
  readonly templateCache: Record<AutomergeUrl, DocHandle<SessionTemplate>>;
  readonly activeSession: Session | null;
  readonly activeSessionHandle: DocHandle<Session> | null;
  readonly activeSessionTemplateHandle: DocHandle<SessionTemplate> | null;
  readonly editingDocHandle: DocHandle<Session | SessionTemplate> | null;
}

// Extend Window interface for global variables
declare global {
  interface Window {
    Automerge: typeof Automerge;
    repo: Repo;
    loadExistingDocument: () => void;
    createNewDocument: () => void;
    clearData: () => void;
    copyMainDocumentUrl: () => void;
    copySerializedMainDocument: () => void;
  }
}

// Make functions globally available for onclick handlers
window.loadExistingDocument = loadExistingDocument;
window.createNewDocument = createNewDocument;
window.clearData = clearData;
window.copyMainDocumentUrl = copyMainDocumentUrl;
window.copySerializedMainDocument = copySerializedMainDocument;

const repo = new Repo({
  network: [new WebSocketClientAdapter('wss://sync.automerge.org')],
  storage: new IndexedDBStorageAdapter(),
});

let mainDocHandle: DocHandle<GymLog> | null = null;

// --------------------------------------------
// New react code

let reactMountedDocUrl: AutomergeUrl | null = null;
const appRoot = createRoot(document.getElementById('react-root')!);
let reactMountedEditingDocUrl: AutomergeUrl | null = null;
const editorRoot = createRoot(document.getElementById('editor-root')!);

function SessionEditor({ gymLogUrl, sessionUrl }: { gymLogUrl: AutomergeUrl, sessionUrl: AutomergeUrl }) {
  const [gymLog, changeGymLog] = useDocument<GymLog>(gymLogUrl);
  const [sessionDoc, changeSession] = useDocument<Session | SessionTemplate>(sessionUrl);

  if (gymLog === undefined || sessionDoc === undefined) return null;

  const exerciseNameRef = React.useRef<HTMLInputElement>(null);

  return (
    <div className="container">
      {/* Header Row */}
      <div className="form-row" >
        <label>{isSessionTemplate(sessionDoc) ? 'Plan: ' : 'Session'}</label>
        {/* `condition &&` instead of `if` */}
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
        <input ref={exerciseNameRef} type="text" className="exercise-name-input" placeholder="Exercise Name..." list="exercise-suggestions" id="new-exercise-input" />
        <button
          onClick={() => {
            const input = document.getElementById('new-exercise-input') as HTMLInputElement;
            const name = exerciseNameRef.current?.value ?? '';
            const exerciseName = getOrCreateExercise_(name, gymLog.exerciseLibrary, gymLog.userId, changeGymLog);
            if (exerciseName) {
              changeSession((d) => {
                d.exercises.push({
                  name: input.value,
                  sets: [{}],
                  notes: '',
                });
              });
            }
          }}
        >
          Add Exercise
        </button>
      </div>

      {/* Done button */}
      <button
        className="ok-btn"
        onClick={() => {
          changeGymLog((d: GymLog) => {
            d.editingDocUrl = null;
          });
        }}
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

  // const addExerciseRow = createFormRow();

  // const exerciseNameInput = createExerciseNameInput();

  // const addExerciseBtn = document.createElement('button');
  // addExerciseBtn.textContent = 'Add Exercise';
  // addExerciseBtn.onclick = () => {
  //   const exerciseName = getOrCreateExercise(ctx, exerciseNameInput.value);
  //   if (exerciseName) {
  //     sessionHandle.change((d: Session | SessionTemplate) => {
  //       d.exercises.push({
  //         name: exerciseName,
  //         sets: [{}],
  //         notes: '',
  //       });
  //     });
  //   }
  // };

  // const saveBtn = document.createElement('button');
  // saveBtn.textContent = 'Done';
  // saveBtn.className = 'ok-btn';
  // saveBtn.onclick = () => stopEditing(ctx);

  // addExerciseRow.append(exerciseNameInput, addExerciseBtn);

  // // Assemble the editor
  // const editorDiv = document.createElement('div');
  // editorDiv.append(headerRow, exercisesBuilder, addExerciseRow, saveBtn);
}



function DebugInfo({ mainUrl }: { mainUrl: AutomergeUrl }) {
  const [gymLog, _] = useDocument<GymLog>(mainUrl);

  return (<div className="container" id="debug-container">
    <h3 className="container-header">Debug Info</h3>
    <pre id="debug-output">{JSON.stringify(gymLog, null, 2)}</pre>
  </div>);
}

async function createRenderContext(gymLogHandle: DocHandle<GymLog>): Promise<RenderContext> {
  const gymLog: GymLog = gymLogHandle.doc();

  const activeSessionHandle = await (async () => {
    if (!gymLog.activeSessionUrl) return null;

    try {
      const sessionHandle = await repo.find<Session>(gymLog.activeSessionUrl);
      sessionHandle.on('change', () => {
        console.log('Session document changed, re-rendering');
        scheduleRender();
      });
      return sessionHandle;
    } catch (error) {
      return null;
    }
  })();

  const activeSession = activeSessionHandle ? activeSessionHandle.doc() : null;

  const sessionCache: Record<AutomergeUrl, DocHandle<Session>> = {};
  const templateCache: Record<AutomergeUrl, DocHandle<SessionTemplate>> = {};

  await Promise.all([
    ...gymLog.completedSessions.map(async (sessionUrl) => {
      try {
        const sessionHandle = await repo.find<Session>(sessionUrl);
        sessionCache[sessionUrl] = sessionHandle;
      } catch (error) {
        console.warn('Failed to load session:', sessionUrl, error);
      }
    }),
    ...gymLog.sessionTemplates.map(async (url) => {
      try {
        const handle = await repo.find<SessionTemplate>(url);
        templateCache[url] = handle;
      } catch (error) {
        console.warn('Failed to load template:', url, error);
      }
    }),
  ]);

  return {
    gymLog,
    gymLogHandle,
    sessionCache,
    templateCache,
    activeSession,
    activeSessionHandle,
    activeSessionTemplateHandle:
      activeSession && activeSession.template ? templateCache[activeSession.template] : null,
    editingDocHandle: await (async () => {
      if (!gymLog.editingDocUrl) return null;

      const editingHandle = await repo.find<Session | SessionTemplate>(gymLog.editingDocUrl);
      editingHandle.on('change', () => {
        console.log('Editing document changed, re-rendering');
        scheduleRender();
      });
      return editingHandle;
    })(),
  };
}

function recreateExerciseDatalist(ctx: RenderContext): void {
  const existing = document.getElementById('exercise-suggestions');
  if (existing) {
    existing.remove();
  }

  const exerciseDatalist = document.createElement('datalist');
  exerciseDatalist.id = 'exercise-suggestions';

  Object.keys(ctx.gymLog.exerciseLibrary).forEach((exerciseName) => {
    const option = document.createElement('option');
    option.value = exerciseName;
    exerciseDatalist.appendChild(option);
  });

  document.body.appendChild(exerciseDatalist);
}

// Use Immediately Invoked Function Expression to simulate function local static variables,
// to avoid exposing currentRenderPromise and renderQueued globally
const scheduleRender = (() => {
  // The returned function holding references to these variables keeps them alive
  let currentRenderPromise: Promise<void> | null = null;
  let renderQueued = false;

  return function (schedulingCode: string = '') {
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
  loadMainDocument(maybeExistingMainDocUrl);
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

  localStorage.setItem(MAIN_DOC_URL_KEY, mainDocHandle.url);
  mainDocHandle.on('change', (_change: { doc: GymLog }) => {
    console.log('Main document changed, re-rendering');
    scheduleRender();
  });

  scheduleRender();
}

function createMainDocument(username: string) {
  mainDocHandle = repo.create<GymLog>({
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
  mainDocHandle.on('change', (_change: { doc: GymLog }) => {
    console.log('Main document changed, re-rendering');
    scheduleRender();
  });
  scheduleRender();
}

function loadExistingDocument() {
  const mainDocUrlInputElement = document.getElementById(
    'existing-automerge-url-input'
  ) as HTMLInputElement;
  const mainDocUrlInput = mainDocUrlInputElement.value.trim();
  if (!isValidAutomergeUrl(mainDocUrlInput)) {
    alert('Please enter your main document Id with shape: `automerge:<uuid>)');
    return;
  }

  loadMainDocument(mainDocUrlInput);
}

function createNewDocument() {
  const usernameInput = document.getElementById('new-username-input') as HTMLInputElement;

  if (!usernameInput || usernameInput.value.trim().length === 0) {
    alert('Please enter both username and passphrase');
    return;
  }
  createMainDocument(usernameInput.value.trim());
}

function startSession(ctx: RenderContext, templateUrl: AutomergeUrl | null = null) {
  const now = new Date().toISOString();
  const newSessionHandle = repo.create<Session>({
    participants: {
      [ctx.gymLog.userId]: {
        displayName: ctx.gymLog.displayName,
        joinedAt: now,
        leftAt: null,
      },
    },
    exercises: [],
    startedAt: now,
    createdBy: ctx.gymLog.userId,
    template: templateUrl,
  });
  ctx.gymLogHandle.change((d: GymLog) => {
    d.activeSessionUrl = newSessionHandle.url;
  });
}

async function joinSessionFromUrlPrompt(ctx: RenderContext) {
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
    d.participants[ctx.gymLog.userId] = {
      displayName: ctx.gymLog.displayName,
      joinedAt: new Date().toISOString(),
      leftAt: null,
    };
  });
  ctx.gymLogHandle.change((d: GymLog) => {
    d.activeSessionUrl = retrievedDocumentHandle.url;
  });
}

function isActive(participant: ParticipantInfo): boolean {
  return participant.leftAt === null;
}

function completeSession(ctx: RenderContext) {
  if (!ctx.activeSessionHandle) {
    console.log("Can't complete session, no active session");
    return;
  }

  const now: string = new Date().toISOString();

  ctx.activeSessionHandle.change((d: Session) => {
    d.participants[ctx.gymLog.userId].leftAt = now;
  });

  ctx.gymLogHandle.change((d: GymLog) => {
    d.completedSessions.push(ctx.activeSessionHandle!.url);
    d.activeSessionUrl = null;
  });

  console.log('Session completed and archived');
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

async function render(): Promise<void> {
  console.log('Rendering');
  document.getElementById('user-setup')!.style.display = 'none';
  document.getElementById('main-menu-div')!.style.display = 'none';
  document.getElementById('active-session-div')!.style.display = 'none';
  document.getElementById('editor')!.style.display = 'none';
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

  document.getElementById('app-content')!.style.display = 'flex';

  // Update derived state
  const ctx = await createRenderContext(mainDocHandle);
  recreateExerciseDatalist(ctx);

  document.getElementById('current-user')!.textContent = ctx.gymLog.displayName;

  if (ctx.gymLog.editingDocUrl != reactMountedEditingDocUrl) {
    reactMountedEditingDocUrl = ctx.gymLog.editingDocUrl
    editorRoot.render(
      <RepoContext.Provider value={repo}>
        {ctx.gymLog.editingDocUrl !== null &&
          <SessionEditor gymLogUrl={ctx.gymLogHandle.url} sessionUrl={ctx.gymLog.editingDocUrl} />
        }
      </RepoContext.Provider>
    );
  }

  if (ctx.gymLog.editingDocUrl != null) {
    // Don't render anything else
  } else if (ctx.gymLog.editingExerciseName) {
    let editor = document.getElementById('editor') as HTMLDivElement;
    editor.style.display = 'block';
    editor.innerHTML = '';

    editor.appendChild(renderExerciseDocumentEditor(ctx));
  } else if (ctx.activeSessionHandle) {
    renderActiveSession(ctx);
  } else {
    const mainMenuDiv = document.getElementById('main-menu-div')!;
    mainMenuDiv.style.display = 'flex';
    mainMenuDiv.innerHTML = '';
    mainMenuDiv.append(
      renderSessionSetup(ctx),
      renderTemplateContainer(ctx),
      renderExerciseLibrary(ctx)
    );
  }

  // If the doc changes, re-mount React:
  if (reactMountedDocUrl != mainDocHandle.url) {
    console.log("mounting new Doc Url")
    reactMountedDocUrl = mainDocHandle.url
    appRoot.render(
      <RepoContext.Provider value={repo}>
        <DebugInfo mainUrl={mainDocHandle.url} />
      </RepoContext.Provider>
    );
  }
}

function renderSessionSetup(ctx: RenderContext): HTMLDivElement {
  // Create main container
  const container = document.createElement('div');
  container.className = 'container';

  const header = document.createElement('h3');
  header.className = 'container-header';
  header.textContent = 'Sessions';

  const topButtonRow = document.createElement('div');
  topButtonRow.className = 'compact-button-row';

  const startButton = document.createElement('button');
  startButton.className = 'compact-btn ok-btn';
  startButton.textContent = '▶';
  startButton.onclick = () => startSession(ctx);

  const joinButton = document.createElement('button');
  joinButton.className = 'compact-btn btn-colors-subtle';
  joinButton.textContent = '📥';
  joinButton.onclick = () => joinSessionFromUrlPrompt(ctx);

  topButtonRow.append(startButton, joinButton);
  container.append(header, topButtonRow);

  // Create details element for completed sessions
  if (ctx.gymLog.completedSessions.length > 0) {
    const details = document.createElement('details');
    details.className = 'content-details';

    details.ontoggle = () => {
      if (!details.open) {
        return;
      }
      // Protect against multiple append
      if (details.dataset.loaded === 'true') return;

      const completedSessionList = renderCompletedSessionList(ctx);
      details.appendChild(completedSessionList);

      details.dataset.loaded = 'true';
    };

    const summary = document.createElement('summary');
    summary.textContent = `${ctx.gymLog.completedSessions.length} completed sessions`;

    details.append(summary);
    container.append(details);
  }

  return container;
}

function renderTemplateContainer(ctx: RenderContext): HTMLDivElement {
  // Create main container
  const container = document.createElement('div');
  container.className = 'container';

  const header = document.createElement('h3');
  header.className = 'container-header';
  header.textContent = 'Plans';

  const topButtonRow = document.createElement('div');
  topButtonRow.className = 'compact-button-row';

  const createButton = document.createElement('button');
  createButton.className = 'compact-btn btn-colors-subtle';
  createButton.textContent = '➕';
  createButton.style.fontWeight = 'bolder';
  createButton.onclick = () => {
    createAndEditTemplate(ctx);
  };

  const loadButton = document.createElement('button');
  loadButton.className = 'compact-btn btn-colors-subtle';
  loadButton.textContent = '📥';
  loadButton.onclick = () => loadTemplateFromUrlPrompt(ctx);

  topButtonRow.append(createButton, loadButton);
  container.append(header, topButtonRow);

  // Create details element for existing templates
  if (ctx.gymLog.sessionTemplates.length > 0) {
    const details = document.createElement('details');
    details.className = 'content-details';

    details.ontoggle = async () => {
      if (!details.open) {
        return;
      }
      // Protect against multiple append
      if (details.dataset.loaded === 'true') return;

      const templateList = renderTemplateList(ctx);
      details.appendChild(templateList);

      details.dataset.loaded = 'true'; // Mark as loaded
    };

    // Create summary
    const summary = document.createElement('summary');
    summary.textContent = `${ctx.gymLog.sessionTemplates.length} session plans`;
    details.append(summary);
    container.append(details);
  }
  return container;
}

function renderExerciseLibrary(ctx: RenderContext): HTMLDivElement {
  // Create main container
  const container = document.createElement('div');
  container.className = 'container';

  const header = document.createElement('h3');
  header.className = 'container-header';
  header.textContent = 'Exercise Library';

  container.append(header);

  // Create details element for existing exercises
  const exerciseCount = Object.keys(ctx.gymLog.exerciseLibrary).length;
  if (exerciseCount > 0) {
    const details = document.createElement('details');
    details.className = 'content-details';

    details.ontoggle = () => {
      if (!details.open) {
        return;
      }
      // Protect against multiple append
      if (details.dataset.loaded === 'true') return;

      const exerciseList = renderExerciseList(ctx);
      details.appendChild(exerciseList);

      details.dataset.loaded = 'true'; // Mark as loaded
    };

    // Create summary
    const summary = document.createElement('summary');
    summary.textContent = `${exerciseCount} exercises`;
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

function renderEditor<T extends Session | SessionTemplate>(
  ctx: RenderContext,
  doc: T,
  handle: DocHandle<T>
) {
  let templateEditor = document.getElementById('editor') as HTMLDivElement;
  templateEditor.style.display = 'block';
  // templateEditor.innerHTML = '';

  // templateEditor.appendChild(
  //   renderSessionEditor(ctx, doc, handle as DocHandle<Exclude<T, ExerciseDocument>>)
  // );
}

function renderSessionEditor(
  ctx: RenderContext,
  sessionDoc: Session | SessionTemplate,
  sessionHandle: DocHandle<Session | SessionTemplate>
) {
  // Create header
  const headerRow = createFormRow();
  const header = document.createElement('label');
  header.textContent = isSessionTemplate(sessionDoc) ? 'Plan: ' : 'Session';

  headerRow.append(header);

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

  sessionDoc.exercises.forEach((exerciseTemplate, index) => {
    exercisesBuilder.appendChild(
      renderExerciseEditor(ctx, sessionDoc, sessionHandle, exerciseTemplate, index)
    );
  });

  // Initialize sortable for exercises
  Sortable.create(exercisesBuilder, {
    animation: 150,
    handle: '.drag-handle', // Only allow dragging from elements with this class
    onEnd: (evt) => {
      const oldIndex = evt.oldIndex!;
      const newIndex = evt.newIndex!;

      if (oldIndex == newIndex) {
        return;
      }

      sessionHandle.change((d: Session | SessionTemplate) => {
        // Deep copy the exercise
        const exerciseToMove = JSON.parse(JSON.stringify(d.exercises[oldIndex]));
        // Remove and insert
        d.exercises.splice(oldIndex, 1);
        d.exercises.splice(newIndex, 0, exerciseToMove);
      });
    },
  });

  const addExerciseRow = createFormRow();

  const exerciseNameInput = createExerciseNameInput();

  const addExerciseBtn = document.createElement('button');
  addExerciseBtn.textContent = 'Add Exercise';
  addExerciseBtn.onclick = () => {
    const exerciseName = getOrCreateExercise(ctx, exerciseNameInput.value);
    if (exerciseName) {
      sessionHandle.change((d: Session | SessionTemplate) => {
        d.exercises.push({
          name: exerciseName,
          sets: [{}],
          notes: '',
        });
      });
    }
  };

  const saveBtn = document.createElement('button');
  saveBtn.textContent = 'Done';
  saveBtn.className = 'ok-btn';
  saveBtn.onclick = () => {
    ctx.gymLogHandle.change((d: GymLog) => {
      d.editingDocUrl = null;
    });
  }

  addExerciseRow.append(exerciseNameInput, addExerciseBtn);

  // Assemble the editor
  const editorDiv = document.createElement('div');
  editorDiv.append(headerRow, exercisesBuilder, addExerciseRow, saveBtn);
  return editorDiv;
}

function createNotesSection(ctx: RenderContext): HTMLDivElement {
  const notesSection = document.createElement('div');
  notesSection.className = 'form-section';

  const exerciseName = ctx.gymLog.editingExerciseName;
  if (!exerciseName) {
    console.error(
      `Something went wrong, trying to render exerciseDocumentEditor while ctx.gymLog.editingExerciseName is null`
    );
    return notesSection;
  }

  const exercise = ctx.gymLog.exerciseLibrary[exerciseName];

  const notesLabel = document.createElement('label');
  notesLabel.textContent = 'Notes';
  notesLabel.className = 'field-label';
  notesLabel.htmlFor = 'exercise-notes-input';

  const notesTextarea = document.createElement('textarea') as HTMLTextAreaElement;
  notesTextarea.id = 'exercise-notes-input';
  notesTextarea.className = 'notes-textarea';
  notesTextarea.value = exercise.notes || '';
  notesTextarea.placeholder = 'Add exercise notes, instructions, or tips...';
  notesTextarea.rows = 4;

  // Auto-resize functionality
  notesTextarea.addEventListener('input', () => {
    notesTextarea.style.height = 'auto';
    notesTextarea.style.height = notesTextarea.scrollHeight + 'px';
  });

  notesTextarea.addEventListener('blur', () => {
    ctx.gymLogHandle.change((d: GymLog) => {
      const exercise = d.exerciseLibrary[exerciseName];
      exercise.notes = notesTextarea.value;
      exercise.lastEditedAt = new Date().toISOString();
      exercise.lastEditedBy = ctx.gymLog.userId;
    });
  });

  notesSection.append(notesLabel, notesTextarea);
  return notesSection;
}

function createTagsSection(ctx: RenderContext): HTMLDivElement {
  const tagsSection = document.createElement('div');
  tagsSection.className = 'form-section';

  const exerciseName = ctx.gymLog.editingExerciseName;
  if (!exerciseName) {
    console.error(
      `Something went wrong, trying to render tags section while ctx.gymLog.editingExerciseName is null`
    );
    return tagsSection;
  }

  const exercise = ctx.gymLog.exerciseLibrary[exerciseName];

  const tagsLabel = document.createElement('label');
  tagsLabel.textContent = 'Tags';
  tagsLabel.className = 'field-label';

  // Create a mock handle for the tags editor (it expects a DocHandle)
  const mockHandle = {
    change: (fn: (doc: ExerciseDocument) => void) => {
      ctx.gymLogHandle.change((d: GymLog) => {
        fn(d.exerciseLibrary[exerciseName]);
        d.exerciseLibrary[exerciseName].lastEditedAt = new Date().toISOString();
        d.exerciseLibrary[exerciseName].lastEditedBy = ctx.gymLog.userId;
      });
    },
  } as DocHandle<ExerciseDocument>;

  const tagsEditor = renderTagsEditor(exercise, mockHandle, ctx.gymLog.userId);

  tagsSection.append(tagsLabel, tagsEditor);
  return tagsSection;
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
  ctx: RenderContext,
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

  if (!ctx.gymLog.exerciseLibrary[oldName]) {
    console.error(`Exercise "${oldName}" does not exist`);
    return;
  }

  // Check if target exercise already exists - offer merge
  let isMergeOperation = false;
  if (ctx.gymLog.exerciseLibrary[newName]) {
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
    ...ctx.gymLog.completedSessions.map(async (sessionUrl) => {
      const handle = await repo.find<Session>(sessionUrl);
      sessionHandles.push(handle);
      return handle;
    }),

    ...ctx.gymLog.sessionTemplates.map(async (templateUrl) => {
      const handle = await repo.find<SessionTemplate>(templateUrl);
      templateHandles.push(handle);
      return handle;
    }),

    ...(ctx.activeSessionHandle ? [Promise.resolve(ctx.activeSessionHandle)] : []),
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
  ctx.gymLogHandle.change((d: GymLog) => {
    if (isMergeOperation) {
      mergeExerciseMetaData(
        d.exerciseLibrary[oldName],
        d.exerciseLibrary[newName],
        ctx.gymLog.userId
      );
    } else {
      // Regular rename operation
      d.exerciseLibrary[newName] = JSON.parse(JSON.stringify(d.exerciseLibrary[oldName]));
      d.exerciseLibrary[newName].name = newName;
      d.exerciseLibrary[newName].lastEditedAt = new Date().toISOString();
      d.exerciseLibrary[newName].lastEditedBy = ctx.gymLog.userId;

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
  ctx: RenderContext,
  sourceExerciseName: string,
  targetExerciseName: string
) {
  const sourceExercise = ctx.gymLog.exerciseLibrary[sourceExerciseName];
  const targetExercise = ctx.gymLog.exerciseLibrary[targetExerciseName];

  if (!sourceExercise || !targetExercise) {
    console.error('Source or target exercise not found');
    return;
  }

  ctx.gymLogHandle.change((d: GymLog) => {
    // Add source exercise name as alias to target exercise
    targetExercise.aliases.push(sourceExercise.name);
    mergeExerciseMetaData(sourceExercise, targetExercise, ctx.gymLog.userId);
    // Remove the source exercise
    delete d.exerciseLibrary[sourceExerciseName];

    if (d.editingExerciseName === sourceExerciseName) {
      d.editingExerciseName = targetExerciseName;
    }
  });

  console.log(`Successfully merged "${sourceExerciseName}" as alias of "${targetExerciseName}"`);
}

function renderExerciseDocumentEditor(ctx: RenderContext): HTMLDivElement {
  const exerciseName = ctx.gymLog.editingExerciseName;
  const editorDiv = document.createElement('div');
  if (!exerciseName) {
    console.error(
      `Something went wrong, trying to render exerciseDocumentEditor while ctx.gymLog.editingExerciseName is null`
    );
    return editorDiv;
  }
  // Create header
  const headerRow = createFormRow();
  const header = document.createElement('label');
  header.className = 'container-header';
  header.textContent = 'Exercise: ';
  headerRow.append(header);

  const nameInput = createExerciseNameInput(exerciseName);

  // Rename button (always available)
  const renameBtn = document.createElement('button');
  renameBtn.textContent = 'Rename';
  renameBtn.className = 'btn-colors-subtle';
  renameBtn.disabled = true;
  renameBtn.onclick = () => {
    const newName = nameInput.value.trim();
    if (newName && newName !== exerciseName) {
      renameExercise(ctx, exerciseName, newName, false);
    }
  };

  // Merge button (only when target exists)
  const mergeBtn = document.createElement('button');
  mergeBtn.textContent = 'Merge';
  mergeBtn.className = 'btn-colors-subtle';
  mergeBtn.disabled = true;
  mergeBtn.onclick = () => {
    const newName = nameInput.value.trim();
    if (newName && newName !== exerciseName) {
      renameExercise(ctx, exerciseName, newName, true);
    }
  };

  // Alias button (only when target exists)
  const aliasBtn = document.createElement('button');
  aliasBtn.textContent = 'Make Alias';
  aliasBtn.className = 'btn-colors-subtle';
  aliasBtn.disabled = true;
  aliasBtn.onclick = () => {
    const newName = nameInput.value.trim();
    if (newName && newName !== exerciseName) {
      aliasExercise(ctx, exerciseName, newName);
    }
  };

  // Update button states when input changes
  const updateButtonStates = () => {
    const newName = nameInput.value.trim();
    const hasChanged = newName !== exerciseName;
    const targetExists = newName in ctx.gymLog.exerciseLibrary;
    const isEmpty = !newName;

    renameBtn.disabled = !hasChanged || isEmpty || targetExists;

    if (targetExists && hasChanged) {
      mergeBtn.disabled = false;
      aliasBtn.disabled = false;
      renameBtn.disabled = true;
    } else {
      mergeBtn.disabled = true;
      aliasBtn.disabled = true;
      renameBtn.disabled = false;
    }
  };

  nameInput.addEventListener('input', updateButtonStates);
  nameInput.addEventListener('blur', updateButtonStates);

  headerRow.append(nameInput, renameBtn, mergeBtn, aliasBtn);

  // Done button
  const doneRow = createFormRow();
  const doneBtn = document.createElement('button');
  doneBtn.textContent = 'Done';
  doneBtn.className = 'ok-btn';
  doneBtn.onclick = () => {
    ctx.gymLogHandle.change((d: GymLog) => {
      d.editingExerciseName = null;
    });
  };

  doneRow.append(doneBtn);

  // Assemble the editor
  editorDiv.append(
    headerRow,
    renderExerciseMetaData(ctx.gymLog.exerciseLibrary[exerciseName]),
    createNotesSection(ctx),
    createTagsSection(ctx),
    doneRow
  );
  return editorDiv;
}

function ExerciseNameInput({ value, ...rest }: { value: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input type="text" className="exercise-name-input" placeholder='Exercise Name...' list="exercise-suggestions" defaultValue={value} {...rest} />
  )
}

function createExerciseNameInput(value: string = ''): HTMLInputElement {
  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.className = 'exercise-name-input';
  nameInput.placeholder = 'Start typing...';
  nameInput.value = value;
  nameInput.setAttribute('list', 'exercise-suggestions');
  return nameInput;
}

function getOrCreateExercise(ctx: RenderContext, exerciseName: string): string | null {
  if (!exerciseName.trim()) {
    alert('Exercise name cannot be empty.');
    return null;
  }

  // Check if exercise already exists as primary name or alias
  for (const exercise of Object.values(ctx.gymLog.exerciseLibrary)) {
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
    createdBy: ctx.gymLog.userId,
    lastEditedBy: ctx.gymLog.userId,
    notes: '',
    tags: [],
  };

  ctx.gymLogHandle.change((d: GymLog) => {
    d.exerciseLibrary[exerciseName] = newExercise;
  });

  return newExercise.name;
}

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
        <ExerciseNameInput value={sessionDoc.exercises[exerciseIndex].name} onBlur={(e) => {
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

function renderExerciseEditor(
  ctx: RenderContext,
  doc: Session | SessionTemplate,
  sessionHandle: DocHandle<Session | SessionTemplate>,
  exercise: Exercise,
  exerciseIndex: number
): HTMLDivElement {
  const exerciseId = `template-exercise-${exerciseIndex}`;
  const exerciseDiv = document.createElement('div');
  exerciseDiv.className = 'template-exercise';

  const exerciseHeader = createFormRow();

  const nameLabel = document.createElement('label');
  nameLabel.textContent = 'Exercise Name:';

  const nameInput = createExerciseNameInput(exercise.name);
  nameInput.addEventListener('blur', () => {
    sessionHandle.change((session: Session | SessionTemplate) => {
      const exerciseName = getOrCreateExercise(ctx, nameInput.value);
      if (exerciseName) {
        session.exercises[exerciseIndex].name = exerciseName;
      }
    });
  });

  exerciseHeader.append(nameLabel, nameInput);



  // Create button row
  const buttonRow = document.createElement('div');
  buttonRow.className = 'compact-button-row';

  // Add close button
  const removeButton = document.createElement('button');
  removeButton.className = 'compact-btn close-btn';
  removeButton.textContent = '✘';
  removeButton.title = 'Remove exercise';
  removeButton.onclick = () => {
    sessionHandle.change((d) => {
      d.exercises.splice(exerciseIndex, 1);
    });
  };

  // Drag handle
  const dragHandle = document.createElement('div');
  dragHandle.className = 'compact-btn btn-colors-subtle drag-handle';
  dragHandle.textContent = '⋮';
  dragHandle.title = 'Drag to reorder';

  buttonRow.append(removeButton, dragHandle);

  // Create the sets container section
  const setsDetails = document.createElement('details');
  setsDetails.className = 'content-details';
  setsDetails.open = true;

  const setsLabel = document.createElement('summary');
  setsLabel.textContent = `${exercise.sets.length} Sets`;

  const setsListDiv = document.createElement('div');
  setsListDiv.className = 'content-list';
  setsListDiv.id = `${exerciseId}-sets`;

  exercise.sets.forEach((set, setIndex) => {
    if (canBeLogged(set)) {
      setsListDiv.appendChild(
        renderSetSummary(doc, sessionHandle, ctx.gymLog.userId, set, exerciseIndex, setIndex)
      );
    } else {
      setsListDiv.appendChild(
        renderSetEditor(doc, sessionHandle, ctx.gymLog.userId, set, exerciseIndex, setIndex)
      );
    }
  });

  // Initialize sortable for sets within this exercise
  Sortable.create(setsListDiv, {
    animation: 150,
    handle: '.drag-handle', // Updated to use the new class name
    onEnd: (evt) => {
      const oldIndex = evt.oldIndex!;
      const newIndex = evt.newIndex!;

      if (oldIndex == newIndex) {
        return;
      }

      sessionHandle.change((d: Session | SessionTemplate) => {
        const exercise = d.exercises[exerciseIndex];
        const setToMove = JSON.parse(JSON.stringify(exercise.sets[oldIndex]));
        // Remove and insert
        exercise.sets.splice(oldIndex, 1);
        exercise.sets.splice(newIndex, 0, setToMove);
      });
    },
  });

  const addSetButton = document.createElement('button');
  addSetButton.textContent = 'Add Set';
  addSetButton.style.marginTop = '5px';
  addSetButton.onclick = () => addSetToExercise(sessionHandle, exerciseIndex);

  setsDetails.append(setsLabel, setsListDiv, addSetButton);

  exerciseDiv.append(exerciseHeader, setsDetails, buttonRow);
  return exerciseDiv;
}


function renderSetSummary(
  doc: Session | SessionTemplate,
  handle: DocHandle<Session | SessionTemplate>,
  userId: string,
  set: ExerciseSet,
  exerciseIndex: number,
  setIndex: number
): HTMLDivElement {
  const summaryDiv = document.createElement('div');
  summaryDiv.className = 'set-summary';

  // Format the set summary text
  const summaryText = formatExerciseSet(set) || 'Empty set';
  const summarySpan = document.createElement('span');
  summarySpan.className = 'set-summary-text';
  summarySpan.textContent = `${summaryText}`;

  // Create notes as separate element if present
  let notesDiv = null;
  if (set.notes && set.notes.trim()) {
    notesDiv = document.createElement('div');
    notesDiv.className = 'set-notes-preview';
    notesDiv.textContent = set.notes;
  }

  // Create button row
  const buttonRow = document.createElement('div');
  buttonRow.className = 'compact-button-row';

  // Edit button
  const editBtn = document.createElement('button');
  editBtn.className = 'compact-btn btn-colors-subtle';
  editBtn.textContent = '✏️';
  editBtn.title = 'Edit set';
  editBtn.onclick = (e) => {
    e.preventDefault();
    const fullEditor = renderSetEditor(doc, handle, userId, set, exerciseIndex, setIndex);
    summaryDiv.replaceWith(fullEditor);
  };

  // Remove button
  const removeSetBtn = document.createElement('button');
  removeSetBtn.className = 'compact-btn close-btn';
  removeSetBtn.textContent = '✘';
  removeSetBtn.title = 'Remove set';
  removeSetBtn.onclick = () => {
    handle.change((d: Session | SessionTemplate) => {
      d.exercises[exerciseIndex].sets.splice(setIndex, 1);
    });
  };

  // Drag handle
  const dragHandle = document.createElement('div');
  dragHandle.className = 'compact-btn btn-colors-subtle drag-handle';
  dragHandle.textContent = '⋮';
  dragHandle.title = 'Drag to reorder';

  buttonRow.append(editBtn, removeSetBtn, dragHandle);

  if (notesDiv) {
    summaryDiv.append(summarySpan, notesDiv, buttonRow);
  } else {
    summaryDiv.append(summarySpan, buttonRow);
  }
  return summaryDiv;
}



function SetItem({ sessionUrl, userId, exerciseIndex, setIndex }: { sessionUrl: AutomergeUrl, userId: string, exerciseIndex: number, setIndex: number }) {

  const [isEditing, setIsEditing] = React.useState(false);
  const [sessionDoc, changeSession] = useDocument<Session | SessionTemplate>(sessionUrl);

  if (!sessionDoc) return null;

  const set = sessionDoc.exercises[exerciseIndex].sets[setIndex];
  const setIsEmpty = (!set.weight_kg && !set.reps && !set.duration_seconds);

  if (isEditing || setIsEmpty) {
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
    <div className="set-summary">
      <span className="set-summary-text">{formatExerciseSet(set) || 'Empty set'}</span>
      {set.notes && set.notes.trim() &&
        <div className="set-notes-preview">{set.notes}</div>}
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

  const [sessionDoc, changeSession] = useDocument<Session | SessionTemplate>(sessionUrl);

  if (sessionDoc === undefined) return null;

  let set = sessionDoc.exercises[exerciseIndex].sets[setIndex];


  // Form state - initialized from the existing set
  const [weight, setWeight] = React.useState(set.weight_kg ? convertKgToDisplayUnit(set.weight_kg, set.weightDisplayUnit || 'kg') : 0);
  const [weightUnit, setWeightUnit] = React.useState(set.weightDisplayUnit || 'kg');
  const [reps, setReps] = React.useState(set.reps || 0);
  const [duration, setDuration] = React.useState(set.duration_seconds ? convertSecondsToDisplayUnit(set.duration_seconds, set.durationDisplayUnit || 'm') : 0);
  const [durationUnit, setDurationUnit] = React.useState(set.durationDisplayUnit || 'm');
  const [notes, setNotes] = React.useState(set.notes || '');
  const [performedBy, setPerformedBy] = React.useState(set.performedBy || userId);


  const handleSave = () => {
    const weightKg = weight ? convertWeightToKg(weight, weightUnit) : undefined;
    const durationSeconds = duration ? convertDurationToSeconds(duration, durationUnit) : undefined;

    if (!weightKg && !reps && !durationSeconds) {
      alert('Enter at least weight, reps, or duration!');
      return;
    }

    changeSession((d) => {
      const originalSet = d.exercises[exerciseIndex].sets[setIndex];
      const editedSet: ExerciseSet = {
        performedBy,
        loggedAt: originalSet.loggedAt || new Date().toISOString(),
        loggedBy: originalSet.loggedBy || userId,
      };

      if (weightKg) {
        editedSet.weight_kg = weightKg;
        editedSet.weightDisplayUnit = weightUnit;
      }
      if (reps) { editedSet.reps = reps }
      if (durationSeconds) {
        editedSet.duration_seconds = durationSeconds;
        editedSet.durationDisplayUnit = durationUnit;
      }
      if (notes) editedSet.notes = notes;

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

function renderSetEditor(
  doc: Session | SessionTemplate,
  handle: DocHandle<Session | SessionTemplate>,
  userId: string,
  set: ExerciseSet,
  exerciseIndex: number,
  setIndex: number
): HTMLDivElement {
  const displayWeight = set.weight_kg
    ? convertKgToDisplayUnit(set.weight_kg, set.weightDisplayUnit || 'kg')
    : 0;

  const displayDuration = set.duration_seconds
    ? convertSecondsToDisplayUnit(set.duration_seconds, set.durationDisplayUnit || 'm')
    : 0;

  const formElements: SetLogFormElements = {
    weight: createWeightInput(displayWeight),
    weightUnit: createWeightUnitSelect(set.weightDisplayUnit || 'kg'),
    reps: createRepsInput(set.reps || 0),
    duration: createDurationInput(displayDuration),
    durationUnit: createDurationUnitSelect(set.durationDisplayUnit || 'm'),
    notes: createNotesInput(set.notes || ''),
    performedBy: createPerformerSelect(),
  };

  const updateSetFromForm = () => {
    handle.change((d: Session | SessionTemplate) => {
      const setData = createSetDataFromForm(formElements, userId);
      if (setData) {
        // Preserve the original loggedAt, loggedBy, performedBy if they exist
        const originalSet = d.exercises[exerciseIndex].sets[setIndex];
        d.exercises[exerciseIndex].sets[setIndex] = {
          ...setData,
          loggedAt: originalSet.loggedAt || setData.loggedAt,
          loggedBy: originalSet.loggedBy || setData.loggedBy,
          performedBy: originalSet.performedBy || setData.performedBy,
        };
      }
    });
  };
  // Create form layout
  const setDiv = createSetInputLayout(formElements, doc, userId);

  // Create button row
  const buttonRow = document.createElement('div');
  buttonRow.className = 'compact-button-row';

  // Add done button to switch back to summary view
  const doneBtn = document.createElement('button');
  doneBtn.className = 'compact-btn ok-btn';
  doneBtn.textContent = '✓';
  doneBtn.title = 'Done editing';
  doneBtn.onclick = (e) => {
    updateSetFromForm();
    e.preventDefault();
    const summaryView = renderSetSummary(doc, handle, userId, set, exerciseIndex, setIndex);
    setDiv.replaceWith(summaryView);
  };

  buttonRow.append(doneBtn);
  setDiv.append(buttonRow);
  return setDiv;
}

function addSetToExercise(
  handle: DocHandle<Session | SessionTemplate>,
  exerciseIndex: number,
  set?: ExerciseSet
): void {
  handle.change((d: Session | SessionTemplate) => {
    d.exercises[exerciseIndex].sets.push(set ? set : {});
  });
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

function renderSessionInfo(ctx: RenderContext, session: Session): HTMLDivElement {
  const sessionInfoDiv = document.createElement('div');
  sessionInfoDiv.className = 'info-container';

  // Create primary info line with start time
  const primaryInfoDiv = document.createElement('div');
  primaryInfoDiv.className = 'session-primary-info';

  const startTimeSpan = document.createElement('span');
  const startedAt = new Date(session.startedAt);
  startTimeSpan.className = 'session-start-time';
  startTimeSpan.textContent = startedAt.toLocaleString();

  primaryInfoDiv.appendChild(startTimeSpan);

  // Create secondary info line for template and participants
  const secondaryInfoDiv = document.createElement('div');
  secondaryInfoDiv.className = 'session-secondary-info';

  if (session.template) {
    const templateInfo = document.createElement('span');
    templateInfo.className = 'session-template-info';
    const templateName =
      session.template in ctx.templateCache
        ? ctx.templateCache[session.template].doc().name
        : '[Removed]';
    templateInfo.textContent = `📋 ${templateName}`;
    secondaryInfoDiv.appendChild(templateInfo);
  }

  // Add participants with icon
  const participantsList = renderParticipantsList(session);
  participantsList.className = 'session-participants-info';
  const participantsText = participantsList.textContent || '';
  participantsList.textContent = `👥 ${participantsText.replace('Participants: ', '')}`;
  secondaryInfoDiv.appendChild(participantsList);

  sessionInfoDiv.append(primaryInfoDiv, secondaryInfoDiv);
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

function renderExercisePrimaryInfo(exercise: ExerciseDocument): HTMLDivElement {
  const primaryInfoDiv = document.createElement('div');
  primaryInfoDiv.className = 'exercise-primary-info';

  const nameSpan = document.createElement('span');
  nameSpan.className = 'exercise-name-compact';
  nameSpan.textContent = exercise.name;

  primaryInfoDiv.appendChild(nameSpan);
  return primaryInfoDiv;
}

function renderExerciseSecondaryInfo(
  ctx: RenderContext,
  exercise: ExerciseDocument
): HTMLDivElement {
  const secondaryContainer = document.createElement('div');
  secondaryContainer.className = 'exercise-info-compact';

  // Create secondary info line for usage stats and tags
  const secondaryInfoDiv = document.createElement('div');
  secondaryInfoDiv.className = 'exercise-secondary-info';

  // Find the most recent performance of this exercise
  let lastPerformance: { date: Date; set: ExerciseSet; session: Session } | null = null;

  for (const handle of Object.values(ctx.sessionCache)) {
    const session = handle.doc();
    const sessionDate = new Date(session.startedAt);

    for (const ex of session.exercises) {
      if (ex.name === exercise.name && ex.sets.length > 0) {
        // Find the last set in this exercise that has actual performance data
        const lastSet = ex.sets
          .filter((set) => set.weight_kg || set.reps || set.duration_seconds)
          .pop();

        if (lastSet && (!lastPerformance || sessionDate > lastPerformance.date)) {
          lastPerformance = { date: sessionDate, set: lastSet, session };
        }
      }
    }
  }

  // Display last performance info
  if (lastPerformance) {
    // Last performance time
    const lastTimeSpan = document.createElement('span');
    lastTimeSpan.className = 'exercise-secondary-info-item';
    const timeAgo = formatTimeAgo(lastPerformance.date);
    lastTimeSpan.textContent = `📅 ${timeAgo}`;
    secondaryInfoDiv.appendChild(lastTimeSpan);

    // Last performance data
    const lastDataSpan = document.createElement('span');
    lastDataSpan.className = 'exercise-secondary-info-item';
    const setInfo = formatExerciseSet(lastPerformance.set);
    lastDataSpan.textContent = `🏋️ ${setInfo || 'No data'}`;
    secondaryInfoDiv.appendChild(lastDataSpan);
  }

  // Add simplified usage stats
  const totalSessions = Object.values(ctx.sessionCache).filter((handle) =>
    handle.doc().exercises.some((ex) => ex.name === exercise.name)
  ).length;

  if (totalSessions > 0) {
    const usageSpan = document.createElement('span');
    usageSpan.className = 'exercise-secondary-info-item';
    usageSpan.textContent = `📊 ${totalSessions} sessions`;
    secondaryInfoDiv.appendChild(usageSpan);
  }

  // Add tags if present (simplified)
  if (exercise.tags && exercise.tags.length > 0) {
    const tagsSpan = document.createElement('span');
    tagsSpan.className = 'exercise-secondary-info-item';
    const tagText =
      exercise.tags.length > 2
        ? `🏷️ ${exercise.tags.slice(0, 2).join(', ')}...`
        : `🏷️ ${exercise.tags.join(', ')}`;
    tagsSpan.textContent = tagText;
    secondaryInfoDiv.appendChild(tagsSpan);
  }

  // Add aliases if present
  if (exercise.aliases && exercise.aliases.length > 0) {
    const aliasesDiv = document.createElement('div');
    aliasesDiv.className = 'exercise-secondary-info-item';
    const aliasText =
      exercise.aliases.length > 2
        ? `🔗 ${exercise.aliases.slice(0, 2).join(', ')}...`
        : `🔗 ${exercise.aliases.join(', ')}`;
    aliasesDiv.textContent = aliasText;
    aliasesDiv.title = `Aliases: ${exercise.aliases.join(', ')}`;
    secondaryInfoDiv.appendChild(aliasesDiv);
  }

  secondaryContainer.appendChild(secondaryInfoDiv);

  // Add notes if present
  if (exercise.notes && exercise.notes.trim()) {
    const notesDiv = document.createElement('div');
    notesDiv.className = 'exercise-notes-compact';
    notesDiv.textContent = exercise.notes;
    secondaryContainer.appendChild(notesDiv);
  }

  return secondaryContainer;
}

function renderTags(doc: ExerciseDocument): HTMLDivElement {
  const tagsContainer = document.createElement('div');
  tagsContainer.className = 'tags-container';

  doc.tags.forEach((tag) => {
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

function renderTagsEditor(
  doc: ExerciseDocument,
  handle: DocHandle<ExerciseDocument>,
  userId: string
): HTMLDivElement {
  const tagEditorContainer = document.createElement('div');
  const tagContainer = document.createElement('div');
  tagContainer.className = 'tags-container';

  doc.tags.forEach((tag) => {
    const tagDiv = document.createElement('div');
    tagDiv.className = 'tag';

    const tagSpan = document.createElement('span');
    tagSpan.className = 'tag-label';
    tagSpan.textContent = tag;
    tagDiv.appendChild(tagSpan);

    const removeTagBtn = document.createElement('button');
    removeTagBtn.className = 'btn-remove-tag';
    removeTagBtn.textContent = 'x';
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

  tagEditorContainer.append(tagContainer, tagInputRow);

  return tagEditorContainer;
}

function renderActiveSession(ctx: RenderContext) {
  if (!ctx.activeSessionHandle) {
    return;
  }
  const activeSessionHandle = ctx.activeSessionHandle;
  const activeSessionDiv = document.getElementById('active-session-div')! as HTMLDivElement;
  activeSessionDiv.style.display = 'block';
  activeSessionDiv.innerHTML = '';

  // Create header
  const header = document.createElement('div');
  header.id = 'active-session-header';
  header.style.cssText = 'display: flex; align-items: center; gap: 10px;';

  const title = document.createElement('h2');
  title.textContent = 'Current Session';

  const buttonRow = document.createElement('div');
  buttonRow.className = 'compact-button-row';

  const shareButton = document.createElement('button');
  shareButton.className = 'compact-btn btn-colors-subtle';
  shareButton.textContent = '📤';
  shareButton.title = 'Copy session share URL';
  shareButton.addEventListener('click', () =>
    copyToClipboard(
      activeSessionHandle.url,
      'Session share URL copied to clipboard',
      'Copy the session share URL: '
    )
  );

  buttonRow.append(shareButton);

  header.append(title, buttonRow);

  // Create session info
  const session = activeSessionHandle.doc();
  const sessionInfo = renderSessionInfo(ctx, session);

  // Create main content based on session type
  let mainContent: HTMLDivElement;
  if (ctx.activeSessionTemplateHandle) {
    mainContent = renderTemplateBasedSessionContent(
      ctx,
      activeSessionHandle,
      ctx.activeSessionTemplateHandle.doc()
    );
  } else {
    mainContent = renderFreeFormSessionContent(ctx, session, activeSessionHandle);
  }

  activeSessionDiv.append(header, sessionInfo, mainContent);
}

function renderTemplateBasedSessionContent(
  ctx: RenderContext,
  sessionHandle: DocHandle<Session>,
  template: SessionTemplate
): HTMLDivElement {
  const session = sessionHandle.doc();
  const contentDiv = document.createElement('div');

  // Template name display
  const templateInfo = document.createElement('div');
  templateInfo.innerHTML = `Template: <span>${template.name}</span>`;

  // Exercises container
  const exercisesContainer = document.createElement('div');

  template.exercises.forEach((exerciseTemplate) => {
    const exerciseDiv = document.createElement('div');
    exerciseDiv.className = 'template-exercise-container';
    exerciseDiv.style.cssText =
      'margin: 20px 0; padding: 15px; border: 2px solid #ddd; border-radius: 8px; background: #f9f9f9;';

    const exerciseTitle = document.createElement('h3');
    exerciseTitle.textContent = exerciseTemplate.name;
    exerciseDiv.appendChild(exerciseTitle);

    const completedExercise = session.exercises.find((ex) => ex.name === exerciseTemplate.name);
    const completedSets = completedExercise?.sets || [];

    exerciseTemplate.sets.forEach((setTemplate, setIndex) => {
      const setDiv = document.createElement('div');
      const isCompleted = setIndex < completedSets.length;

      setDiv.className = 'template-set';
      setDiv.style.cssText = `margin: 10px 0; padding: 15px; border: 1px solid ${isCompleted ? '#28a745' : '#ccc'
        }; border-radius: 5px; background: ${isCompleted ? '#d4edda' : 'white'};`;

      if (!isCompleted) {
        const setForm = createTemplateSetForm(
          ctx,
          setTemplate,
          exerciseTemplate.name,
          session,
          sessionHandle,
          ctx.gymLog.userId
        );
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
  completeButton.addEventListener('click', () => completeSession(ctx));

  contentDiv.append(templateInfo, exercisesContainer, completeButton);
  return contentDiv;
}

function createWeightInput(value: number): HTMLInputElement {
  return createNumberInput(value, 'set-input-field set-input-field--weight');
}
function createRepsInput(value: number): HTMLInputElement {
  return createNumberInput(value, 'set-input-field set-input-field--reps');
}
function createDurationInput(value: number): HTMLInputElement {
  return createNumberInput(value, 'set-input-field set-input-field--duration');
}

function createDurationUnitSelect(value: string): HTMLSelectElement {
  return createSelectInput(['s', 'm', 'h'], value, 'set-input-select');
}

function createWeightUnitSelect(value: string): HTMLSelectElement {
  return createSelectInput(['kg', 'lb'], value, 'set-input-select');
}

function createNotesInput(value?: string): HTMLInputElement {
  return createTextInput(
    value || '',
    'Optional notes...',
    'set-input-field set-input-field--notes'
  );
}

function createSetInputLayout(
  formElements: SetLogFormElements,
  session: Session | SessionTemplate,
  userId: string
): HTMLDivElement {
  const form = document.createElement('div');
  form.className = 'container';
  form.style.position = 'relative';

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

  form.append(setInputsRow, notesRow);

  if (isSession(session)) {
    const participantOptions = generateParticipantOptions(session, userId);
    if (participantOptions.length > 1) {
      const performerSelectGroup = createInputGroup('Performed by:', [formElements.performedBy!]);
      performerSelectGroup.append(...participantOptions);
      form.append(performerSelectGroup);
    }
  }
  return form;
}

function createTemplateSetForm(
  ctx: RenderContext,
  setTemplate: ExerciseSet,
  exerciseName: string,
  session: Session,
  sessionHandle: DocHandle<Session>,
  userId: string
): HTMLDivElement {
  const formContainer = document.createElement('div');
  formContainer.style.cssText = 'display: flex; align-items: center; gap: 15px;';

  // Checkbox
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.style.cssText = 'transform: scale(1.5); flex-shrink: 0;';

  // Create form inputs (reuse your existing input creation logic)
  const formElements: SetLogFormElements = {
    weight: createWeightInput(setTemplate.weight_kg || 0),
    weightUnit: createWeightUnitSelect(setTemplate.weightDisplayUnit || 'kg'),
    reps: createRepsInput(setTemplate.reps || 0),
    duration: createDurationInput(
      setTemplate.duration_seconds ? Math.floor(setTemplate.duration_seconds / 60) : 0
    ),
    durationUnit: createDurationUnitSelect(setTemplate.durationDisplayUnit || 'm'),
    notes: createNotesInput(setTemplate.notes),
  };

  const inputsContainer = createSetInputLayout(formElements, session, userId);
  inputsContainer.style.marginBottom = '0rem'; // Override style for better spacing inside checkbox container

  // Checkbox handler
  checkbox.addEventListener('change', () => {
    if (checkbox.checked) {
      // Capture the current input
      const setData = createSetDataFromForm(formElements, userId);
      if (!setData) {
        return;
      }
      // This might trigger a re-render via adding a new exerciseUrl to the mainDoc.
      const maybeExerciseName = getOrCreateExercise(ctx, exerciseName);
      if (maybeExerciseName) {
        logSet(setData, maybeExerciseName, sessionHandle);
        return;
      }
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

function createSelectInput(
  options: string[],
  selected: string,
  className?: string
): HTMLSelectElement {
  const select = document.createElement('select');
  if (className) select.className = className;

  options.forEach((option) => {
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
        Completed: ${formatExerciseSet(completedSet)}
        by ${session.participants[completedSet.performedBy!]?.displayName}
        at ${new Date(completedSet.loggedAt!).toLocaleTimeString()}
    `;

  container.append(checkbox, completedInfo);
  return container;
}

function renderFreeFormSessionContent(
  ctx: RenderContext,
  session: Session,
  sessionHandle: DocHandle<Session>
): HTMLDivElement {
  const contentDiv = document.createElement('div');

  const exerciseNameInput = createExerciseNameInput();

  contentDiv.append(createInputGroup('Exercise: ', [exerciseNameInput]));

  // Create form elements using helper functions
  const formElements: SetLogFormElements = {
    weight: createWeightInput(0),
    weightUnit: createWeightUnitSelect('kg'),
    reps: createRepsInput(0),
    duration: createDurationInput(0),
    durationUnit: createDurationUnitSelect('m'),
    notes: createNotesInput(''),
    performedBy: createPerformerSelect(),
  };

  const form = createSetInputLayout(formElements, session, ctx.gymLog.userId);

  const logSetButton = document.createElement('button');
  logSetButton.textContent = 'Log Set';
  logSetButton.addEventListener('click', () => {
    // Capture the current input
    const setData = createSetDataFromForm(formElements, ctx.gymLog.userId);
    if (!setData) {
      return;
    }
    // This might trigger a re-render via adding a new exerciseUrl to the mainDoc.
    const exerciseName = getOrCreateExercise(ctx, exerciseNameInput.value);
    if (exerciseName) {
      logSet(setData, exerciseName, sessionHandle);
    }
  });

  form.append(logSetButton);

  const completeButton = document.createElement('button');
  completeButton.textContent = 'Done';
  completeButton.style.background = '#28a745';
  completeButton.addEventListener('click', () => completeSession(ctx));

  // Exercises display
  const completedExercisesContainer = document.createElement('div');
  completedExercisesContainer.className = 'content-list';
  session.exercises.forEach(async (exercise) => {
    completedExercisesContainer.appendChild(renderExerciseDisplay(exercise, session));
  });

  contentDiv.append(form, completeButton, completedExercisesContainer);
  return contentDiv;
}

function renderExerciseDisplay(exercise: Exercise, doc: Session | SessionTemplate): HTMLDivElement {
  const exerciseDiv = document.createElement('div');
  exerciseDiv.className = 'exercise';

  const exerciseTitle = document.createElement('h3');
  exerciseTitle.className = 'container-header';
  exerciseTitle.textContent = exercise.name;
  exerciseDiv.appendChild(exerciseTitle);

  if (isSession(doc)) {
    exercise.sets.forEach((set) => {
      exerciseDiv.appendChild(renderCompletedSet(set, doc));
    });
  } else {
    exercise.sets.forEach((set, index) => {
      exerciseDiv.appendChild(renderPlannedSet(set, index));
    });
  }

  return exerciseDiv;
}

function renderCompletedSet(set: ExerciseSet, session: Session): HTMLDivElement {
  const setDiv = document.createElement('div');
  setDiv.className = 'set-summary set-summary--completed';

  const setInfo = formatExerciseSet(set);
  const performedByName = session.participants[set.performedBy!]?.displayName || 'Unknown User';
  const loggedByName = set.loggedBy
    ? session.participants[set.loggedBy]?.displayName || 'Unknown User'
    : performedByName;

  const performedInfo = performedByName !== loggedByName ? ` (logged by ${loggedByName})` : '';

  const setInfoSpan = document.createElement('span');
  setInfoSpan.className = 'set-summary-text set-summary-text--completed';
  setInfoSpan.textContent = `${setInfo}${performedInfo}`;

  const timeInfoSpan = document.createElement('div');
  timeInfoSpan.className = 'set-meta-info';
  const loggedTime = new Date(set.loggedAt!).toLocaleTimeString();
  timeInfoSpan.textContent = `${performedByName} @ ${loggedTime}`;

  setDiv.append(setInfoSpan, timeInfoSpan);

  if (set.notes && set.notes.trim()) {
    const notesDiv = document.createElement('div');
    notesDiv.className = 'set-notes-preview';
    notesDiv.textContent = set.notes;
    setDiv.appendChild(notesDiv);
  }
  return setDiv;
}

function renderPlannedSet(set: any, index: number): HTMLDivElement {
  const setDiv = document.createElement('div');
  setDiv.className = 'set-summary set-summary--planned';

  const setInfoSpan = document.createElement('span');
  setInfoSpan.className = 'set-summary-text set-summary-text--planned';

  const plannedInfo = formatPlannedSet(set);
  setInfoSpan.textContent = `Set ${index + 1}: ${plannedInfo}`;

  setDiv.appendChild(setInfoSpan);

  if (set.notes && set.notes.trim()) {
    const notesDiv = document.createElement('div');
    notesDiv.className = 'set-notes-preview';
    notesDiv.textContent = set.notes;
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

function createSetDataFromForm(
  formElements: SetLogFormElements,
  userId: string
): ExerciseSet | null {
  const weightValue = parseNumberInputValue(formElements.weight);
  const weightUnit = formElements.weightUnit.value;
  const reps = parseNumberInputValue(formElements.reps);
  const durationValue = parseNumberInputValue(formElements.duration);
  const durationUnit = formElements.durationUnit.value;
  const notes = formElements.notes.value.trim() || undefined;
  const performedBy = formElements.performedBy ? formElements.performedBy.value : userId;

  // Convert to SI units
  const weight = weightValue ? convertWeightToKg(weightValue, weightUnit) : undefined;
  const duration = durationValue
    ? convertDurationToSeconds(durationValue, durationUnit)
    : undefined;

  if (!weight && !reps && !duration) {
    alert('Enter at least weight, reps, or duration!');
    return null;
  }

  const setData: ExerciseSet = {
    weightDisplayUnit: weightUnit,
    durationDisplayUnit: durationUnit,
    loggedAt: new Date().toISOString(),
    loggedBy: userId,
    performedBy: performedBy || userId,
  };

  if (weight) setData.weight_kg = weight;
  if (reps) setData.reps = reps;
  if (duration) setData.duration_seconds = duration;
  if (notes) setData.notes = notes;
  return setData;
}

function logSet(set: ExerciseSet, exerciseName: string, sessionHandle: DocHandle<Session>): void {
  sessionHandle.change((session: Session) => {
    let exercise = session.exercises.find((ex) => ex.name === exerciseName);
    if (exercise) {
      exercise.sets.push(set);
    } else {
      session.exercises.push({
        name: exerciseName,
        sets: [set],
        notes: '',
      });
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

function serialize(ctx: RenderContext): string {
  let debugInfo: any = {};

  debugInfo.mainDocument = ctx.gymLog;
  debugInfo.mainDocumentUrl = ctx.gymLogHandle.url;
  // Convert arrays to objects with URLs as keys
  debugInfo.completedSessions = Object.fromEntries(
    Object.values(ctx.sessionCache).map((handle) => [handle.url, handle.doc()])
  );

  debugInfo.sessionTemplates = Object.fromEntries(
    Object.values(ctx.templateCache).map((handle) => [handle.url, handle.doc()])
  );

  debugInfo.activeSession = ctx.activeSession;
  debugInfo.editingDoc = ctx.editingDocHandle
    ? { url: ctx.editingDocHandle.url, value: ctx.editingDocHandle.doc() }
    : null;

  return JSON.stringify(debugInfo, null, 2);
}

function showDebugInfo(ctx: RenderContext) {
  const debugOutput = document.getElementById('debug-output') as HTMLElement;
  debugOutput.textContent = serialize(ctx);
}

function copyMainDocumentUrl(): void {
  if (!mainDocHandle) {
    alert('No document loaded');
    return;
  }
  copyToClipboard(
    mainDocHandle.url.toString(),
    'Document URL copied to clipboard. You can access your gym data from any browser by entering this URL!',
    'Copy your document URL: '
  );
}

async function copySerializedMainDocument(): Promise<void> {
  if (!mainDocHandle) {
    alert('No document loaded');
    return;
  }

  copyToClipboard(
    serialize(await createRenderContext(mainDocHandle)),
    'Gym data copied to clipboard',
    'Copy your gym data:'
  );
}

function clearData(): void {
  if (confirm('This will log you out and clear all local data. Are you sure?')) {
    if (mainDocHandle) {
      localStorage.removeItem(MAIN_DOC_URL_KEY);
    }

    mainDocHandle = null;
    scheduleRender();
  }
}

function createAndEditTemplate(ctx: RenderContext): DocHandle<SessionTemplate> {
  const now = new Date().toISOString();
  const templateHandle = repo.create<SessionTemplate>({
    name: '',
    exercises: [],
    createdBy: ctx.gymLog.userId,
    createdAt: now,
    lastEditedAt: now,
    lastEditedBy: ctx.gymLog.userId,
  });

  ctx.gymLogHandle.change((d: GymLog) => {
    d.sessionTemplates.push(templateHandle!.url);
    d.editingDocUrl = templateHandle!.url;
  });
  return templateHandle;
}

function edit(ctx: RenderContext, url: AutomergeUrl) {
  ctx.gymLogHandle.change((d: GymLog) => {
    d.editingDocUrl = url;
  });
}

function removeSessionTemplate(url: AutomergeUrl) {
  mainDocHandle?.change((d: GymLog) => {
    d.sessionTemplates = d.sessionTemplates.filter((templateUrl) => templateUrl !== url);
  });
}


function renderTemplateList(ctx: RenderContext): HTMLDivElement {
  const templateListDiv = document.createElement('div');
  templateListDiv.className = 'content-list';

  templateListDiv.append(
    ...Object.values(ctx.templateCache)
      .sort((a, b) => {
        return new Date(b.doc().lastEditedAt).getTime() - new Date(a.doc().lastEditedAt).getTime();
      })
      .map((handle) => renderDocListElement(ctx, handle.doc(), handle))
  );

  return templateListDiv;
}

function renderExerciseList(ctx: RenderContext): HTMLDivElement {
  const contentListDiv = document.createElement('div');
  contentListDiv.className = 'content-list';

  contentListDiv.append(
    ...Object.entries(ctx.gymLog.exerciseLibrary)
      .sort(([nameA, _], [nameB, __]) => {
        return nameA.localeCompare(nameB);
      })
      .map(([_, exerciseDoc]) => renderExerciseListElement(ctx, exerciseDoc))
  );

  return contentListDiv;
}

function renderExerciseListElement(
  ctx: RenderContext,
  exerciseDoc: ExerciseDocument
): HTMLDivElement {
  const templateDiv = document.createElement('div');
  templateDiv.className = 'list-item list-item--compact';

  // Create wrapper for primary header content to avoid button collision
  const headerWrapper = document.createElement('div');
  headerWrapper.className = 'item-header-wrapper';

  const sessionHeader = document.createElement('div');
  sessionHeader.className = 'item-header';

  // Only put primary info (exercise name) in the padded wrapper
  const primaryInfo = renderExercisePrimaryInfo(exerciseDoc);
  sessionHeader.append(primaryInfo);
  headerWrapper.append(sessionHeader);

  // Check if exercise is referenced by any sessions or templates
  const isReferencedInSessions = Object.values(ctx.sessionCache).some((handle) =>
    handle.doc().exercises.some((ex) => ex.name === exerciseDoc.name)
  );

  const isReferencedInTemplates = Object.values(ctx.templateCache).some((handle) =>
    handle.doc().exercises.some((ex) => ex.name === exerciseDoc.name)
  );

  const isInUse = isReferencedInSessions || isReferencedInTemplates;

  // Create compact button row
  const buttonRow = document.createElement('div');
  buttonRow.className = 'compact-button-row';

  // Edit button (✏️)
  const editButton = document.createElement('button');
  editButton.className = 'compact-btn btn-colors-subtle';
  editButton.textContent = '✏️';
  editButton.title = 'Edit exercise';
  editButton.addEventListener('click', () => {
    ctx.gymLogHandle.change((d: GymLog) => {
      d.editingExerciseName = exerciseDoc.name;
    });
  });

  buttonRow.append(editButton);

  // Only add remove button if exercise is not in use
  if (!isInUse) {
    const removeButton = document.createElement('button');
    removeButton.className = 'compact-btn close-btn';
    removeButton.textContent = '✘';
    removeButton.title = 'Remove exercise';
    removeButton.addEventListener('click', () => {
      mainDocHandle?.change((d: GymLog) => {
        delete d.exerciseLibrary[exerciseDoc.name];
      });
    });
    buttonRow.append(removeButton);
  }

  // Secondary info can use full width - it goes outside the header wrapper
  const secondaryInfo = renderExerciseSecondaryInfo(ctx, exerciseDoc);

  templateDiv.append(headerWrapper, buttonRow, secondaryInfo);
  return templateDiv;
}

function renderDocListElement(
  ctx: RenderContext,
  doc: Session | SessionTemplate,
  handle: DocHandle<Session | SessionTemplate>
): HTMLDivElement {
  const templateDiv = document.createElement('div');
  templateDiv.className = 'list-item list-item--compact';

  // Create wrapper for header content to avoid button collision
  const headerWrapper = document.createElement('div');
  headerWrapper.className = 'item-header-wrapper';

  const sessionHeader = document.createElement('div');
  sessionHeader.className = 'item-header';

  let headerContent: HTMLDivElement;
  if (isSession(doc)) {
    headerContent = renderSessionInfo(ctx, doc);
  } else {
    headerContent = document.createElement('div');
    headerContent.className = 'item-title-text';
    headerContent.textContent = doc.name;
  }

  // Create button row container
  const buttonRow = document.createElement('div');
  buttonRow.className = 'compact-button-row';

  // Start button - only for templates
  if (isSessionTemplate(doc)) {
    const startButton = document.createElement('button');
    startButton.className = 'compact-btn ok-btn';
    startButton.textContent = '▶';
    startButton.title = 'Start session';
    startButton.addEventListener('click', () => startSession(ctx, handle.url));
    buttonRow.append(startButton);
  }

  // Edit button (✏️)@
  const editButton = document.createElement('button');
  editButton.className = 'compact-btn btn-colors-subtle';
  editButton.textContent = '✏️';
  editButton.title = 'Edit';
  editButton.addEventListener('click', () => edit(ctx, handle.url));

  buttonRow.append(editButton);

  // Share button (📤)
  const shareButton = document.createElement('button');
  shareButton.className = 'compact-btn btn-colors-subtle';
  shareButton.textContent = '📤';
  shareButton.title = 'Share';
  shareButton.addEventListener('click', () =>
    copyToClipboard(handle.url, 'Share URL copied to clipboard', 'Copy the share URL: ')
  );
  buttonRow.append(shareButton);

  if (
    !(
      isSessionTemplate(doc) &&
      Object.values(ctx.sessionCache).some(
        (sessionHandle) => sessionHandle.doc().template == handle.url
      )
    )
  ) {
    const removeButton = document.createElement('button');
    removeButton.className = 'compact-btn close-btn';
    removeButton.textContent = '✘';
    removeButton.title = isSession(doc) ? 'Remove session' : 'Remove template';
    if (isSession(doc)) {
      removeButton.addEventListener('click', () => {
        mainDocHandle?.change((d) => {
          const indexToRemove = d.completedSessions.findIndex((val) => val == handle.url);
          d.completedSessions.splice(indexToRemove, 1);
        });
      });
    } else {
      removeButton.addEventListener('click', () => removeSessionTemplate(handle.url));
    }
    buttonRow.append(removeButton);
  }

  sessionHeader.append(headerContent);
  headerWrapper.append(sessionHeader);
  templateDiv.append(headerWrapper, buttonRow, renderExerciseDetails(doc));

  return templateDiv;
}

function renderExerciseDetails(session: Session | SessionTemplate): HTMLDetailsElement {
  const exerciseDetails = document.createElement('details');
  exerciseDetails.className = 'content-details';
  exerciseDetails.ontoggle = () => {
    if (!exerciseDetails.open) {
      return;
    }
    if (exerciseDetails.dataset.populated == 'true') {
      return;
    }

    const exerciseList = document.createElement('div');
    exerciseList.className = 'content-list';
    exerciseList.append(
      ...session.exercises.map((exercise): HTMLDivElement => {
        return renderExerciseDisplay(exercise, session);
      })
    );
    exerciseDetails.dataset.populated = 'true';
    exerciseDetails.append(exerciseList);
  };
  const exerciseSummary = document.createElement('summary');
  exerciseSummary.innerHTML = `${Object.keys(session.exercises).length} Exercises`;
  exerciseDetails.append(exerciseSummary);
  return exerciseDetails;
}

function renderCompletedSessionList(ctx: RenderContext): HTMLDivElement {
  const completedSessionList = document.createElement('div');
  completedSessionList.className = 'content-list';

  completedSessionList.append(
    ...Object.values(ctx.sessionCache)
      .sort((a, b) => {
        return new Date(b.doc().startedAt).getTime() - new Date(a.doc().startedAt).getTime(); // Most recent first
      })
      .map((handle) => renderDocListElement(ctx, handle.doc(), handle))
  );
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

function unique<T>(array: T[]): T[] {
  return Array.from(new Set(array));
}

async function loadTemplateFromUrlPrompt(ctx: RenderContext) {
  const maybeUrl = promptUrlInput('Enter Plan URL', 'automerge:...');
  if (!maybeUrl) {
    return;
  }

  if (maybeUrl in ctx.templateCache) {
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

  const knownPrimaryExerciseNames = Object.keys(ctx.gymLog.exerciseLibrary);
  const knownExerciseAliases = Object.values(ctx.gymLog.exerciseLibrary).flatMap(
    (ex) => ex.aliases
  );
  const knownExerciseNames = new Set([...knownPrimaryExerciseNames, ...knownExerciseAliases]);

  const template = templateHandle.doc();
  const templateExerciseNames = unique(template.exercises.map((e) => e.name));

  const unknownTemplateExerciseNames = templateExerciseNames.filter(
    (name) => !knownExerciseNames.has(name)
  );

  const now = new Date().toISOString();
  ctx.gymLogHandle.change((d: GymLog) => {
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

  return parts.join(' × ');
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

// Common session rendering utilities
function generateParticipantOptions(
  sessionDoc: Session,
  currentUserId: string
): HTMLOptionElement[] {
  return Object.entries(sessionDoc.participants)
    .filter(([_, info]) => isActive(info))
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

async function performMigrations(mainDocHandle: DocHandle<GymLog>, repo: Repo): Promise<void> {
  const gymLog = mainDocHandle.doc();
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
