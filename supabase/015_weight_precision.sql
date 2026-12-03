-- Kindred body weight precision, file 15. Run after 001 to 014.
--
-- Body weight was kept to 0.1 kg, which is 0.22 lb, so a weight typed in
-- pounds could not come back as typed (193 lb saved as 87.5 kg and showed
-- as 192.9 lb). Two decimals in kilograms round-trip every weight typed to
-- 0.1 lb. Only the stored precision changes; no row is dropped or remapped.
--
-- member_cards reads athlete_profiles.weight_kg, so it is dropped and made
-- again unchanged (same as 009_timeline.sql) around the type change.

begin;

drop view if exists member_cards;

alter table athlete_profiles alter column weight_kg type numeric(6,2);
alter table weigh_ins alter column weight_kg type numeric(6,2);

-- The friend card, as in 009_timeline.sql.
create view member_cards with (security_invoker = false) as
  select p.id, p.display_name, p.handle, p.bio, p.avatar_path, p.visibility,
    jsonb_strip_nulls(jsonb_build_object(
      'workouts', case when coalesce(s.share->>'workouts', 'true') <> 'false' then c.card->'workouts' end,
      'streak',   case when coalesce(s.share->>'streak', 'true') <> 'false' then c.card->'streak' end,
      'perWeek',  case when coalesce(s.share->>'perWeek', 'true') <> 'false' then c.card->'perWeek' end,
      'top',      case when coalesce(s.share->>'lifts', 'true') <> 'false' then c.card->'top' end,
      'height_cm', case when s.share->>'height' = 'true' then to_jsonb(a.height_cm) end,
      'weight_kg', case when s.share->>'weight' = 'true' then to_jsonb(a.weight_kg) end,
      'age',      case when s.share->>'age' = 'true' and a.birth_year is not null
                       then to_jsonb(extract(year from now())::int - a.birth_year) end
    )) as stats,
    c.updated_at as stats_at
  from profiles p
  left join user_settings s on s.user_id = p.id
  left join profile_cards c on c.user_id = p.id
  left join athlete_profiles a on a.user_id = p.id
  where p.id = auth.uid()
     or (is_member() and p.visibility = 'members' and not p.disabled);
revoke all on member_cards from public, anon;
grant select on member_cards to authenticated;

commit;
