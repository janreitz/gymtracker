export interface ExerciseSet {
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

export interface ExerciseDocument {
  name: string;
  aliases: string[];
  notes: string;
  tags: string[];
  createdAt: string;
  createdBy: string;
  lastEditedAt: string;
  lastEditedBy: string;
}

export interface Exercise {
  name: string;
  sets: ExerciseSet[];
  notes: string;
}

export interface ParticipantInfo {
  displayName: string;
  joinedAt: string;
  leftAt: string | null; // null = still active
}

export interface SessionTemplate {
  name: string;
  exercises: Exercise[];
  createdAt: string;
  createdBy: string;
  lastEditedAt: string;
  lastEditedBy: string;
}

export interface Session {
  participants: Record<string, ParticipantInfo>; // userId -> info
  exercises: Exercise[];
  startedAt: string;
  createdBy: string; // userid
  completedAt?: string;
  lastEditedAt?: string;
  lastEditedBy?: string;
  template: string | null; // AutomergeUrl
}

export function isSessionTemplate(obj: any): obj is SessionTemplate {
  return !('participants' in obj);
}

export function isSession(item: any): item is Session {
  return 'participants' in item;
}