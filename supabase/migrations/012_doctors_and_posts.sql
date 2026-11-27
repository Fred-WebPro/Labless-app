-- Labless for doctors: verified medical professionals publish articles on the site.
-- A doctor is any account that applied; only "verified" doctors can write, and only
-- published posts are public. Moderation (verify, publish) happens in the admin panel
-- with the service role.

-- ---------- Doctors ----------

create table if not exists public.doctors (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null check (char_length(full_name) between 2 and 120),
  credentials text check (char_length(credentials) <= 80),
  specialty text not null check (char_length(specialty) between 2 and 80),
  workplace text check (char_length(workplace) <= 160),
  country text not null check (country ~ '^[A-Z]{2}$'),
  city text check (char_length(city) <= 80),
  license_number text check (char_length(license_number) <= 60),
  npi text check (npi is null or npi ~ '^[0-9]{10}$'),
  bio text check (char_length(bio) <= 1500),
  website text check (char_length(website) <= 300),
  document_path text,
  agreed_at timestamptz not null default now(),
  status text not null default 'pending' check (status in ('pending', 'verified', 'rejected')),
  review_note text,
  verified_at timestamptz,
  verified_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.doctors enable row level security;

drop policy if exists doctors_select_own on public.doctors;
create policy doctors_select_own on public.doctors for select to authenticated using (id = auth.uid());
drop policy if exists doctors_insert_own on public.doctors;
create policy doctors_insert_own on public.doctors for insert to authenticated
  with check (id = auth.uid() and status = 'pending' and verified_at is null and verified_by is null);
drop policy if exists doctors_update_own on public.doctors;
create policy doctors_update_own on public.doctors for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

revoke update on public.doctors from authenticated;
grant update (full_name, credentials, specialty, workplace, country, city, license_number, npi, bio, website, document_path)
  on public.doctors to authenticated;

-- Changing the identity or licence details of a verified or rejected doctor sends the
-- profile back to review.
create or replace function public.doctors_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  if coalesce(auth.role(), '') <> 'service_role' and old.status <> 'pending' and (
    new.full_name is distinct from old.full_name or new.country is distinct from old.country or
    new.license_number is distinct from old.license_number or new.npi is distinct from old.npi or
    new.document_path is distinct from old.document_path or new.specialty is distinct from old.specialty
  ) then
    new.status := 'pending';
    new.verified_at := null;
    new.verified_by := null;
  end if;
  return new;
end $$;

drop trigger if exists doctors_guard on public.doctors;
create trigger doctors_guard before update on public.doctors for each row execute function public.doctors_guard();

-- The public face of a verified doctor: no licence numbers or documents.
create or replace view public.doctor_profiles as
  select id, full_name, credentials, specialty, workplace, country, city, bio, website, verified_at
  from public.doctors
  where status = 'verified';

grant select on public.doctor_profiles to anon, authenticated;

-- ---------- Posts ----------

create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.doctors (id) on delete cascade,
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 80),
  locale text not null default 'en' check (locale in ('en', 'es', 'ru')),
  title text not null check (char_length(title) between 10 and 140),
  description text not null check (char_length(description) between 20 and 200),
  body text not null check (char_length(body) <= 40000),
  topics text[] not null default '{}',
  sources jsonb not null default '[]'::jsonb,
  status text not null default 'draft'
    check (status in ('draft', 'submitted', 'changes_requested', 'published', 'rejected')),
  review_note text,
  submitted_at timestamptz,
  published_at timestamptz,
  reviewed_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists posts_status_published on public.posts (status, published_at desc);
create index if not exists posts_author on public.posts (author_id);

alter table public.posts enable row level security;

-- Anyone reads published posts; authors also read their own.
drop policy if exists posts_select on public.posts;
create policy posts_select on public.posts for select to anon, authenticated
  using (status = 'published' or author_id = auth.uid());

-- Only verified doctors write.
drop policy if exists posts_insert on public.posts;
create policy posts_insert on public.posts for insert to authenticated
  with check (
    author_id = auth.uid()
    and status in ('draft', 'submitted')
    and exists (select 1 from public.doctors d where d.id = auth.uid() and d.status = 'verified')
  );

-- Authors edit their own posts until they are published or rejected.
drop policy if exists posts_update on public.posts;
create policy posts_update on public.posts for update to authenticated
  using (author_id = auth.uid() and status in ('draft', 'submitted', 'changes_requested'))
  with check (author_id = auth.uid() and status in ('draft', 'submitted'));

drop policy if exists posts_delete on public.posts;
create policy posts_delete on public.posts for delete to authenticated
  using (author_id = auth.uid() and status <> 'published');

revoke update on public.posts from authenticated;
grant update (slug, locale, title, description, body, topics, sources, status) on public.posts to authenticated;

create or replace function public.posts_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  if new.status = 'submitted' and (tg_op = 'INSERT' or old.status is distinct from 'submitted') then
    new.submitted_at := now();
    new.review_note := case when tg_op = 'INSERT' then null else old.review_note end;
  end if;
  return new;
end $$;

drop trigger if exists posts_guard on public.posts;
create trigger posts_guard before insert or update on public.posts for each row execute function public.posts_guard();

-- ---------- Storage: private licence documents ----------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('doctor-docs', 'doctor-docs', false, 10485760,
        array['image/jpeg', 'image/png', 'image/heic', 'image/webp', 'application/pdf'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists doctor_docs_select on storage.objects;
create policy doctor_docs_select on storage.objects for select to authenticated
  using (bucket_id = 'doctor-docs' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists doctor_docs_insert on storage.objects;
create policy doctor_docs_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'doctor-docs' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists doctor_docs_delete on storage.objects;
create policy doctor_docs_delete on storage.objects for delete to authenticated
  using (bucket_id = 'doctor-docs' and (storage.foldername(name))[1] = auth.uid()::text);
