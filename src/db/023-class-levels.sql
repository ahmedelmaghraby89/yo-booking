-- v23: the same class can run at a different intensity in each weekly slot.
ALTER TABLE schedule_rules ADD COLUMN level TEXT NOT NULL DEFAULT '';
