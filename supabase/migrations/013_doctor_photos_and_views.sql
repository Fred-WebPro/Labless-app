-- Labless for doctors, part two: a profile photo and view statistics for the author's
-- cabinet. Photos are public (they appear on the profile and under every post); view
-- counts are visible only to the author and the admin panel.

-- ---------- Profile photo ----------

alter table public.doctors add column if not exists photo_path text
  check (photo_path is null or (char_length(photo_path) <= 200 and photo_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]+$'));

grant update (photo_path) on public.doctors to authenticated;

-- The public face of a verified doctor, now with the photo. New columns go last so the
-- view can be replaced in place.
create or replace view public.doctor_profiles as
  select id, full_name, credentials, specialty, workplace, country, city, bio, website, verified_at, photo_path
  from public.doctors
  where status = 'verified';

grant select on public.doctor_profiles to anon, authenticated;

-- Photos live in <uid>/<file>; the site resizes them to a 512 px JPEG before upload,
-- which also drops the camera's EXIF data (location included).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('doctor-photos', 'doctor-photos', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists doctor_photos_select on storage.objects;
create policy doctor_photos_select on storage.objects for select to authenticated
  using (bucket_id = 'doctor-photos' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists doctor_photos_insert on storage.objects;
create policy doctor_photos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'doctor-photos' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists doctor_photos_delete on storage.objects;
create policy doctor_photos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'doctor-photos' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------- Views ----------

-- One row per post (or profile) per UTC day. Readers' browsers report a view through the
-- functions below; nobody writes these tables directly.
create table if not exists public.post_views (
  post_id uuid not null references public.posts (id) on delete cascade,
  day date not null default (now() at time zone 'utc')::date,
  views integer not null default 0 check (views >= 0),
  primary key (post_id, day)
);

create table if not exists public.profile_views (
  doctor_id uuid not null references public.doctors (id) on delete cascade,
  day date not null default (now() at time zone 'utc')::date,
  views integer not null default 0 check (views >= 0),
  primary key (doctor_id, day)
);

alter table public.post_views enable row level security;
alter table public.profile_views enable row level security;
revoke all on public.post_views, public.profile_views from anon, authenticated;
grant select on public.post_views, public.profile_views to authenticated;

-- Authors see the numbers for their own posts and profile only.
drop policy if exists post_views_own on public.post_views;
create policy post_views_own on public.post_views for select to authenticated
  using (exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid()));
drop policy if exists profile_views_own on public.profile_views;
create policy profile_views_own on public.profile_views for select to authenticated
  using (doctor_id = auth.uid());

-- Count a view of a published post, by slug. Authors reading their own post don't count.
create or replace function public.record_post_view(p_slug text) returns void
language plpgsql security definer set search_path = public as $$
declare
  target uuid;
begin
  select id into target from public.posts
  where slug = p_slug and status = 'published' and author_id is distinct from auth.uid();
  if target is null then return; end if;
  insert into public.post_views (post_id, day, views) values (target, (now() at time zone 'utc')::date, 1)
  on conflict (post_id, day) do update set views = public.post_views.views + 1;
end $$;

-- Count a view of a verified doctor's public profile. The doctor's own visits don't count.
create or replace function public.record_profile_view(p_doctor uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_doctor is not distinct from auth.uid() then return; end if;
  if not exists (select 1 from public.doctors where id = p_doctor and status = 'verified') then return; end if;
  insert into public.profile_views (doctor_id, day, views) values (p_doctor, (now() at time zone 'utc')::date, 1)
  on conflict (doctor_id, day) do update set views = public.profile_views.views + 1;
end $$;

revoke all on function public.record_post_view(text), public.record_profile_view(uuid) from public;
grant execute on function public.record_post_view(text), public.record_profile_view(uuid) to anon, authenticated;

-- The author's cabinet in one call: views per post (all time and the last 30 days), the
-- profile's views, and a daily series for the last 30 days. Runs as the caller, so row
-- level security limits it to their own posts and profile.
create or replace function public.my_view_stats() returns jsonb
language sql stable security invoker set search_path = public as $$
  with since as (select ((now() at time zone 'utc')::date - 29) as d),
  days as (select generate_series((select d from since), (now() at time zone 'utc')::date, interval '1 day')::date as day)
  select jsonb_build_object(
    'posts', coalesce((
      select jsonb_agg(jsonb_build_object('post_id', post_id, 'total', total, 'last30', last30))
      from (
        select post_id, sum(views)::int as total, coalesce(sum(views) filter (where day >= (select d from since)), 0)::int as last30
        from public.post_views group by post_id
      ) p
    ), '[]'::jsonb),
    'profile', jsonb_build_object(
      'total', coalesce((select sum(views)::int from public.profile_views where doctor_id = auth.uid()), 0),
      'last30', coalesce((select sum(views)::int from public.profile_views where doctor_id = auth.uid() and day >= (select d from since)), 0)
    ),
    'daily', (
      select jsonb_agg(jsonb_build_object(
        'day', days.day,
        'posts', coalesce((select sum(views)::int from public.post_views v where v.day = days.day), 0),
        'profile', coalesce((select views from public.profile_views v where v.day = days.day and v.doctor_id = auth.uid()), 0)
      ) order by days.day)
      from days
    )
  );
$$;

revoke all on function public.my_view_stats() from public;
grant execute on function public.my_view_stats() to authenticated;
