-- STEP 13 of 14: Refresh the API schema cache
-- Run this file on its own, wait for "Success", then run the next one.

-- PART 13. Refresh the API schema cache
-- ---------------------------------------------------------------------------
notify pgrst, 'reload schema';

-- ============================================================================
-- Done. If your editor only reports success at the end, you should now see
-- "Success. No rows returned".
-- ============================================================================
