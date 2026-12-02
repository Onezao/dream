-- migration_v015_fix_sub_cover_trigger.sql
-- Fix PL/pgSQL trigger bug: record "new" has no field "timeslot_id"
-- when trg_ts_sub_cover_consistency fires on dream.timeslots.

CREATE OR REPLACE FUNCTION dream.fn_assert_sub_cover_consistency() RETURNS trigger AS $$
DECLARE v_ts_id VARCHAR(12);
DECLARE v_orig VARCHAR(12);
DECLARE v_curr VARCHAR(12);
DECLARE v_status VARCHAR(16);
DECLARE v_sub_count INT;
DECLARE v_match_count INT;
BEGIN
  IF TG_TABLE_NAME = 'timeslots' THEN
    IF TG_OP = 'DELETE' THEN
      v_ts_id := OLD.id;
    ELSE
      v_ts_id := NEW.id;
    END IF;
  ELSE
    IF TG_OP = 'DELETE' THEN
      v_ts_id := OLD.timeslot_id;
    ELSE
      v_ts_id := NEW.timeslot_id;
    END IF;
  END IF;
  SELECT id, original_teacher_id, current_teacher_id, status
    INTO v_ts_id, v_orig, v_curr, v_status
    FROM dream.timeslots WHERE id = v_ts_id;
  IF NOT FOUND OR v_status <> 'SCHEDULED' THEN RETURN NULL; END IF;
  SELECT COUNT(*), COUNT(*) FILTER (WHERE teacher_id = v_curr)
    INTO v_sub_count, v_match_count
    FROM dream.teacher_slot_occupancies
   WHERE timeslot_id = v_ts_id AND occupancy_kind = 'LESSON_SUB_COVER';
  IF v_curr IS DISTINCT FROM v_orig THEN
    IF v_sub_count = 0 OR v_match_count <> v_sub_count THEN
      RAISE EXCEPTION 'LESSON_SUB_COVER teacher mismatch with timeslots.current_teacher_id' USING ERRCODE = '23514';
    END IF;
  ELSIF v_sub_count > 0 THEN
    RAISE EXCEPTION 'Orphan LESSON_SUB_COVER occupancy while current_teacher_id == original_teacher_id' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
