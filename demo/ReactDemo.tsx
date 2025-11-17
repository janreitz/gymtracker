import React, { useState, useEffect } from 'react';
import { DocHandle } from '@automerge/automerge-repo';
import { SetSummary } from '../components/SetSummary';
import { Session, SessionTemplate, ExerciseSet } from '../types';

interface ReactDemoProps {
  handle: DocHandle<Session | SessionTemplate>;
  userId: string;
}

export function ReactDemo({ handle, userId }: ReactDemoProps) {
  const [doc, setDoc] = useState<Session | SessionTemplate | null>(null);
  const [editingSet, setEditingSet] = useState<{
    exerciseIndex: number;
    setIndex: number;
  } | null>(null);

  // Subscribe to Automerge changes
  useEffect(() => {
    const updateDoc = () => {
      setDoc(handle.docSync());
    };
    
    // Initial load
    updateDoc();
    
    // Subscribe to changes
    handle.on('change', updateDoc);
    
    return () => {
      handle.off('change', updateDoc);
    };
  }, [handle]);

  const handleSetEdit = (exerciseIndex: number, setIndex: number) => {
    console.log('Edit set:', exerciseIndex, setIndex);
    setEditingSet({ exerciseIndex, setIndex });
    // Here you would show the set editor component
  };

  const handleSetRemove = (exerciseIndex: number, setIndex: number) => {
    handle.change((d: Session | SessionTemplate) => {
      d.exercises[exerciseIndex].sets.splice(setIndex, 1);
    });
  };

  if (!doc) {
    return <div>Loading...</div>;
  }

  return (
    <div className="react-demo">
      <h2>React + Automerge Demo</h2>
      <p>This shows how your gym tracker components work with React!</p>
      
      {doc.exercises.map((exercise, exerciseIndex) => (
        <div key={exerciseIndex} className="exercise">
          <h3>{exercise.name}</h3>
          {exercise.notes && (
            <p className="exercise-notes">{exercise.notes}</p>
          )}
          
          <div className="sets">
            {exercise.sets.map((set, setIndex) => (
              <SetSummary
                key={setIndex}
                set={set}
                exerciseIndex={exerciseIndex}
                setIndex={setIndex}
                onEdit={() => handleSetEdit(exerciseIndex, setIndex)}
                onRemove={() => handleSetRemove(exerciseIndex, setIndex)}
              />
            ))}
            
            {exercise.sets.length === 0 && (
              <p className="no-sets">No sets recorded yet</p>
            )}
          </div>
          
          <button 
            className="btn"
            onClick={() => {
              handle.change((d: Session | SessionTemplate) => {
                d.exercises[exerciseIndex].sets.push({
                  loggedAt: new Date().toISOString(),
                  loggedBy: userId,
                });
              });
            }}
          >
            Add Set
          </button>
        </div>
      ))}
      
      {editingSet && (
        <div className="editing-indicator">
          <p>Editing set {editingSet.setIndex + 1} of exercise "{doc.exercises[editingSet.exerciseIndex].name}"</p>
          <button onClick={() => setEditingSet(null)}>Cancel</button>
        </div>
      )}
    </div>
  );
}