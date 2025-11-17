import React, { StrictMode, useState, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { ReactDemo } from './demo/ReactDemo';

// Access the global variables from main.ts
declare global {
  interface Window {
    mainDocHandle: any;
    currentUserId: string;
    getCurrentEditingHandle?: () => any; // Function to get currently editing document
  }
}

function App() {
  const [handle, setHandle] = useState<any>(null);
  const [userId, setUserId] = useState<string>('');

  // Check for editing handle periodically
  useEffect(() => {
    const checkForHandle = () => {
      if (window.currentUserId) {
        setUserId(window.currentUserId);
        
        // Try to get the currently editing document (session/template)
        if (window.getCurrentEditingHandle) {
          const editingHandle = window.getCurrentEditingHandle();
          if (editingHandle) {
            setHandle(editingHandle);
            return;
          }
        }
        
        // Fallback: create a demo session if we have mainDocHandle
        if (window.mainDocHandle) {
          // For demo purposes, let's create a mock active session
          const mockSession = {
            docSync: () => ({
              participants: { [window.currentUserId]: { displayName: 'You', joinedAt: new Date().toISOString(), leftAt: null } },
              exercises: [
                {
                  name: 'Bench Press',
                  notes: 'Demo exercise from React',
                  sets: [
                    {
                      weight_kg: 80,
                      weightDisplayUnit: 'kg',
                      reps: 8,
                      loggedAt: new Date().toISOString(),
                      loggedBy: window.currentUserId
                    }
                  ]
                }
              ],
              startedAt: new Date().toISOString(),
              createdBy: window.currentUserId,
              template: null
            }),
            on: (event: string, callback: () => void) => {},
            off: (event: string, callback: () => void) => {},
            change: (fn: (doc: any) => void) => {
              console.log('Demo change called');
            }
          };
          setHandle(mockSession);
        }
      }
    };

    // Check immediately
    checkForHandle();

    // Check periodically in case it loads later
    const interval = setInterval(checkForHandle, 1000);

    return () => clearInterval(interval);
  }, []);

  if (!handle || !userId) {
    return (
      <div style={{ padding: '20px', textAlign: 'center' }}>
        <h3>React Demo</h3>
        <p>Waiting for Automerge document to load...</p>
        <p style={{ fontSize: '14px', color: '#666' }}>
          Make sure you've created or loaded a document in the main app above.
        </p>
      </div>
    );
  }

  return (
    <div>
      <h3 style={{ marginTop: 0, color: '#333' }}>React + Automerge Integration</h3>
      <div style={{ 
        marginBottom: '15px', 
        padding: '10px', 
        backgroundColor: '#f8f9fa', 
        border: '1px solid #e9ecef',
        borderRadius: '4px',
        fontSize: '14px'
      }}>
        <strong>Status:</strong> Connected to Automerge document<br/>
        <strong>User:</strong> {userId}<br/>
        <strong>Document:</strong> {handle.documentId || 'Active'}
      </div>
      <ReactDemo handle={handle} userId={userId} />
    </div>
  );
}

// Initialize React
const container = document.getElementById('react-root');
if (container) {
  const root = createRoot(container);
  root.render(
    <StrictMode>
      <App />
    </StrictMode>
  );
}