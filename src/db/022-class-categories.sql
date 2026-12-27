-- v22: a pass can be limited to one category of class. Blank covers every
-- class, which is how passes sold before this keep working.
ALTER TABLE class_types ADD COLUMN category TEXT NOT NULL DEFAULT '';
ALTER TABLE class_types ADD COLUMN cancel_window_hours INTEGER; -- NULL = the studio-wide setting
ALTER TABLE pack_products ADD COLUMN category TEXT NOT NULL DEFAULT '';
ALTER TABLE pack_products ADD COLUMN note TEXT NOT NULL DEFAULT '';
ALTER TABLE pack_products ADD COLUMN badge TEXT NOT NULL DEFAULT '';
ALTER TABLE passes ADD COLUMN category TEXT NOT NULL DEFAULT '';
