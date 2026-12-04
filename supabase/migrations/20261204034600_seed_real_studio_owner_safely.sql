BEGIN;

-- The real Studio owner is the only account seeded by this migration.
-- Preserve an already-bound Google subject and never promote test accounts.
INSERT INTO public.studio_users (email, role, is_active)
VALUES ('itzbuxa@gmail.com', 'owner', true)
ON CONFLICT (email) DO UPDATE
SET role = 'owner',
    is_active = true,
    updated_at = now();

-- Attach the legacy room only when there is exactly one unowned room and
-- the owner does not already have a room. Existing ownership is never replaced.
WITH unowned_rooms AS (
  SELECT id
  FROM public.studio_rooms
  WHERE owner_email IS NULL
  LIMIT 2
),
eligible_room AS (
  SELECT id
  FROM unowned_rooms
  WHERE (SELECT count(*) FROM unowned_rooms) = 1
    AND NOT EXISTS (
      SELECT 1
      FROM public.studio_rooms
      WHERE lower(owner_email) = 'itzbuxa@gmail.com'
    )
)
UPDATE public.studio_rooms AS rooms
SET owner_email = 'itzbuxa@gmail.com'
FROM eligible_room
WHERE rooms.id = eligible_room.id
  AND rooms.owner_email IS NULL;

COMMIT;
