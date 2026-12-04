-- When the server received an answer, separate from when the student gave it.
-- answered_at comes from the device; a gap means the answer was given offline and synced later.
ALTER TABLE responses ADD COLUMN received_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX ON responses (attempt_id);
