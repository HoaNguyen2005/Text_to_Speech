-- The column stores the voice used for the recording, not a teacher.
ALTER TABLE generated_lectures RENAME COLUMN teacher_id TO voice_id;
