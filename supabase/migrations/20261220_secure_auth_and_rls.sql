-- =========================================================================
-- THE LEARNING GROVE - SECURITY MIGRATION (Supabase Auth + Row Level Security)
--
-- Run this ONCE in the Supabase SQL Editor, at the same time you deploy the
-- new build of the site. Read CHANGES.md first. It does not delete any
-- curricula, reviews, posts or field trips.
--
-- What it does:
--   1. Creates the 3 tables the app already uses but the old seed never made.
--   2. Links the "users" profile table to Supabase Auth (auth_id column) and
--      removes the old unsalted password hashes (column "password" is dropped).
--   3. Sets every existing account back to Parent (or Student). You promote the
--      one owner account by hand afterwards (see the end of this file).
--   4. Turns on Row Level Security on every table and adds rules, so the
--      database (not the browser) decides who may read, add, change or delete.
--   5. Adds a few small server-side functions the new code calls.
-- =========================================================================

begin;

-- -------------------------------------------------------------------------
-- 1. Tables used by the app that the old seed script never created
-- -------------------------------------------------------------------------
create table if not exists public.fieldtrip_reviews (
  id text primary key,
  "tripId" text,
  "userId" text,
  "userName" text,
  rating numeric,
  "favoritePart" text,
  description text,
  "createdAt" bigint
);

create table if not exists public.discussion_requests (
  id text primary key,
  author text,
  email text,
  role text,
  title text,
  category text,
  "categoryLabel" text,
  content text,
  tags text[],
  reason text,
  status text default 'pending',
  created_at timestamptz default now(),
  "userId" text
);

create table if not exists public.content_flags (
  id text primary key,
  "itemType" text,
  "itemId" text,
  reason text,
  "flaggedBy" text,
  "createdAt" text,
  "userId" text
);

-- Columns the policies below rely on (no-ops if they already exist)
alter table public.users add column if not exists "assignedRoles" text[] default array['Parent'];
alter table public.users add column if not exists "parentId" text;
alter table public.users add column if not exists parentid text;
alter table public.users add column if not exists "isSiteOwner" boolean default false;
alter table public.users add column if not exists "isAdmin" boolean default false;
alter table public.users add column if not exists bio text;
alter table public.users add column if not exists "stateRegion" text;
alter table public.users add column if not exists auth_id uuid unique references auth.users(id) on delete set null;

alter table public.curricula           add column if not exists "userId" text;
alter table public.curriculum_reviews  add column if not exists "userId" text;
alter table public.fieldtrips          add column if not exists "userId" text;
alter table public.businessads         add column if not exists "userId" text;
alter table public.posts               add column if not exists "userId" text;
alter table public.communityposts      add column if not exists "userId" text;
alter table public.resources           add column if not exists "userId" text;
alter table public.discussion_requests add column if not exists "userId" text;
alter table public.discussion_requests add column if not exists email text;
alter table public.discussion_requests add column if not exists reason text;
alter table public.content_flags       add column if not exists "userId" text;

-- -------------------------------------------------------------------------
-- 2 + 3. Reset roles and remove the old password hashes
-- -------------------------------------------------------------------------
update public.users
   set role = case when lower(coalesce(role, '')) = 'student' then 'Student' else 'Parent' end,
       "assignedRoles" = array[case when lower(coalesce(role, '')) = 'student' then 'Student' else 'Parent' end],
       "isSiteOwner" = false,
       "isAdmin" = false;

alter table public.users drop column if exists password;

-- -------------------------------------------------------------------------
-- Helper functions (run with owner rights so policies can call them)
-- -------------------------------------------------------------------------
create or replace function public.my_profile_id()
returns text language sql stable security definer set search_path = public as $$
  select id from public.users where auth_id = auth.uid() limit 1
$$;

create or replace function public.my_family_head()
returns text language sql stable security definer set search_path = public as $$
  select coalesce("parentId", parentid, id) from public.users where auth_id = auth.uid() limit 1
$$;

create or replace function public.has_role(r text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.users u
     where u.auth_id = auth.uid()
       and (lower(coalesce(u.role, '')) = lower(r)
            or exists (select 1 from unnest(coalesce(u."assignedRoles", '{}'::text[])) a where lower(a) = lower(r)))
  )
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_role('admin') or public.has_role('siteowner') or public.has_role('owner')
      or exists (select 1 from public.users u
                  where u.auth_id = auth.uid()
                    and (coalesce(u."isSiteOwner", false) or coalesce(u."isAdmin", false)))
$$;

create or replace function public.is_moderator()
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or public.has_role('moderator')
$$;

-- True when the signed-in person may write as this profile id: their own
-- profile, or a Student profile in their own household (the profile switcher).
create or replace function public.can_act_as(target text)
returns boolean language sql stable security definer set search_path = public as $$
  select target is not null and (
    target = public.my_profile_id()
    or exists (select 1 from public.users c
                where c.id = target
                  and lower(coalesce(c.role, '')) = 'student'
                  and coalesce(c."parentId", c.parentid) = public.my_family_head())
  )
$$;

-- -------------------------------------------------------------------------
-- Profiles are created by the database when someone signs up and confirms
-- their email. Nobody can create a profile row or give themselves a role
-- from the browser.
-- -------------------------------------------------------------------------
create or replace function public.handle_auth_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_existing text;
  v_name text;
begin
  if new.email_confirmed_at is null then
    return new;
  end if;
  if exists (select 1 from public.users where auth_id = new.id) then
    return new;
  end if;

  -- Link a profile made earlier for this email (a child a parent added, or an
  -- account from before this migration). Roles were reset above, so linking
  -- never grants Admin or Moderator.
  select id into v_existing
    from public.users
   where auth_id is null and lower(email) = lower(new.email)
   order by id
   limit 1;

  if v_existing is not null then
    update public.users set auth_id = new.id where id = v_existing;
    return new;
  end if;

  v_name := coalesce(nullif(new.raw_user_meta_data->>'name', ''), split_part(new.email, '@', 1));
  insert into public.users (id, email, name, role, "assignedRoles", auth_id)
  values (new.id::text, lower(new.email), v_name, 'Parent', array['Parent'], new.id);
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_auth_user();

drop trigger if exists on_auth_user_confirmed on auth.users;
create trigger on_auth_user_confirmed
  after update of email_confirmed_at on auth.users
  for each row execute function public.handle_auth_user();

-- Only a site owner may change roles, email, sign-in link or family links.
create or replace function public.protect_user_columns()
returns trigger language plpgsql set search_path = public as $$
begin
  if current_user in ('anon', 'authenticated') and not public.is_admin() then
    if new.id is distinct from old.id
       or new.role is distinct from old.role
       or new."assignedRoles" is distinct from old."assignedRoles"
       or new."isSiteOwner" is distinct from old."isSiteOwner"
       or new."isAdmin" is distinct from old."isAdmin"
       or new.auth_id is distinct from old.auth_id
       or new.email is distinct from old.email
       or new."parentId" is distinct from old."parentId"
       or new.parentid is distinct from old.parentid then
      raise exception 'Only a site owner can change roles, email or family links';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists protect_user_columns on public.users;
create trigger protect_user_columns
  before update on public.users
  for each row execute function public.protect_user_columns();

-- -------------------------------------------------------------------------
-- 4. Row Level Security
-- -------------------------------------------------------------------------
-- Remove every existing policy on these tables first: an old "allow all"
-- policy would otherwise stay in force next to the new ones.
do $$
declare p record;
begin
  for p in
    select policyname, tablename from pg_policies
     where schemaname = 'public'
       and tablename in ('users','curricula','curriculum_reviews','fieldtrips','fieldtrip_reviews',
                         'businessads','posts','communityposts','resources','discussion_requests','content_flags')
  loop
    execute format('drop policy if exists %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;

alter table public.users               enable row level security;
alter table public.curricula           enable row level security;
alter table public.curriculum_reviews  enable row level security;
alter table public.fieldtrips          enable row level security;
alter table public.fieldtrip_reviews   enable row level security;
alter table public.businessads         enable row level security;
alter table public.posts               enable row level security;
alter table public.communityposts      enable row level security;
alter table public.resources           enable row level security;
alter table public.discussion_requests enable row level security;
alter table public.content_flags       enable row level security;

revoke all on public.users from anon;

-- users: you see yourself, your household, and (owners) everyone
create policy users_select on public.users for select to authenticated
  using (auth_id = auth.uid()
         or coalesce("parentId", parentid, id) = public.my_family_head()
         or public.is_admin());
create policy users_update on public.users for update to authenticated
  using (auth_id = auth.uid()
         or (lower(coalesce(role, '')) = 'student' and coalesce("parentId", parentid) = public.my_family_head())
         or public.is_admin())
  with check (auth_id = auth.uid()
         or (lower(coalesce(role, '')) = 'student' and coalesce("parentId", parentid) = public.my_family_head())
         or public.is_admin());
create policy users_delete on public.users for delete to authenticated
  using ((lower(coalesce(role, '')) = 'student' and coalesce("parentId", parentid) = public.my_family_head())
         or public.is_admin());
-- No insert policy: profiles are only created by handle_auth_user() and add_child_profile().

-- Public listings: anyone may read; members add their own; owner or moderator changes/deletes
do $$
declare t text;
begin
  foreach t in array array['curricula','fieldtrips','businessads'] loop
    execute format('create policy %I on public.%I for select to anon, authenticated using (true)', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.can_act_as("userId") or public.is_moderator())', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.can_act_as("userId") or public.is_moderator()) with check (public.can_act_as("userId") or public.is_moderator())', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (public.can_act_as("userId") or public.is_moderator())', t || '_delete', t);
  end loop;

  -- Members-only content (matches the site today: reviews and the board are locked for guests)
  foreach t in array array['curriculum_reviews','fieldtrip_reviews','posts','communityposts'] loop
    execute format('create policy %I on public.%I for select to authenticated using (true)', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.can_act_as("userId") or public.is_moderator())', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.can_act_as("userId") or public.is_moderator()) with check (public.can_act_as("userId") or public.is_moderator())', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (public.can_act_as("userId") or public.is_moderator())', t || '_delete', t);
  end loop;
end $$;

-- resources: guests see approved ones; members submit unapproved; moderators approve
create policy resources_select on public.resources for select to anon, authenticated
  using (approved = true or public.is_moderator() or "userId" = public.my_profile_id());
create policy resources_insert on public.resources for insert to authenticated
  with check ((public.can_act_as("userId") and coalesce(approved, false) = false) or public.is_moderator());
create policy resources_update on public.resources for update to authenticated
  using (public.is_moderator()) with check (public.is_moderator());
create policy resources_delete on public.resources for delete to authenticated
  using (public.is_moderator() or (public.can_act_as("userId") and coalesce(approved, false) = false));

-- discussion requests: anyone may ask (guests too); moderators review
create policy discussion_requests_insert on public.discussion_requests for insert to anon, authenticated
  with check (coalesce(status, 'pending') = 'pending' and ("userId" is null or public.can_act_as("userId")));
create policy discussion_requests_select on public.discussion_requests for select to authenticated
  using (public.is_moderator() or "userId" = public.my_profile_id());
create policy discussion_requests_update on public.discussion_requests for update to authenticated
  using (public.is_moderator()) with check (public.is_moderator());
create policy discussion_requests_delete on public.discussion_requests for delete to authenticated
  using (public.is_moderator());

-- content flags: members flag; moderators read and clear
create policy content_flags_insert on public.content_flags for insert to authenticated
  with check (public.can_act_as("userId"));
create policy content_flags_select on public.content_flags for select to authenticated
  using (public.is_moderator());
create policy content_flags_delete on public.content_flags for delete to authenticated
  using (public.is_moderator());

-- -------------------------------------------------------------------------
-- 5. Server-side functions the new browser code calls
-- -------------------------------------------------------------------------

-- Real numbers for the home page, visible to guests too
create or replace function public.site_counts()
returns json language sql stable security definer set search_path = public as $$
  select json_build_object(
    'curricula',   (select count(*) from public.curricula),
    'reviews',     (select count(*) from public.curriculum_reviews),
    'fieldtrips',  (select count(*) from public.fieldtrips),
    'discussions', (select count(*) from public.communityposts),
    'businesses',  (select count(*) from public.businessads),
    'resources',   (select count(*) from public.resources where approved = true)
  )
$$;

-- Average rating and review count per curriculum, from parent reviews only
create or replace function public.curriculum_rating_summary()
returns table ("curriculumId" text, review_count bigint, avg_rating numeric)
language sql stable security definer set search_path = public as $$
  select r."curriculumId", count(*), round(avg(r.rating)::numeric, 1)
    from public.curriculum_reviews r
   where r.rating is not null and r.rating > 0
   group by r."curriculumId"
$$;

-- A parent adds a child profile to their household
create or replace function public.add_child_profile(p_name text, p_email text)
returns public.users language plpgsql security definer set search_path = public as $$
declare
  v_head text := public.my_family_head();
  v_row public.users;
begin
  if v_head is null then raise exception 'Please sign in first'; end if;
  if not (public.has_role('parent') or public.is_admin()) then
    raise exception 'Only a parent account can add a child profile';
  end if;
  if coalesce(trim(p_name), '') = '' or coalesce(trim(p_email), '') = '' then
    raise exception 'Please enter a name and an email';
  end if;
  if exists (select 1 from public.users where lower(email) = lower(trim(p_email))) then
    raise exception 'That email is already registered';
  end if;
  insert into public.users (id, email, name, role, "assignedRoles", "parentId", parentid)
  values ('user-' || gen_random_uuid()::text, lower(trim(p_email)), trim(p_name), 'Student', array['Student'], v_head, v_head)
  returning * into v_row;
  return v_row;
end $$;

-- Link a second parent to the household.
-- NOTE: the other parent is not asked to agree. See CHANGES.md, follow-up items.
create or replace function public.link_co_parent(p_email text)
returns public.users language plpgsql security definer set search_path = public as $$
declare
  v_head text := public.my_family_head();
  v_me text := public.my_profile_id();
  v_target public.users;
begin
  if v_head is null then raise exception 'Please sign in first'; end if;
  select * into v_target from public.users where lower(email) = lower(trim(p_email)) limit 1;
  if v_target.id is null then
    raise exception 'No account found for that email. Ask your co-parent to register first.';
  end if;
  if lower(coalesce(v_target.role, '')) <> 'parent' then
    raise exception 'That account is not a parent account';
  end if;
  if v_target.id = v_me then raise exception 'That is your own account'; end if;
  if coalesce(v_target."parentId", v_target.parentid) is not null then
    raise exception 'That parent already belongs to a household';
  end if;
  if exists (select 1 from public.users c where coalesce(c."parentId", c.parentid) = v_target.id) then
    raise exception 'That parent already has their own household';
  end if;
  update public.users set "parentId" = v_head, parentid = v_head where id = v_target.id returning * into v_target;
  return v_target;
end $$;

-- Board replies and likes (members may reply to and like other people's posts,
-- which the row rules above would otherwise block)
create or replace function public.add_community_reply(p_post_id text, p_reply jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_reply jsonb;
begin
  if not public.can_act_as(p_reply->>'userId') then
    raise exception 'You can only reply as yourself or your own child profile';
  end if;
  v_reply := p_reply || jsonb_build_object('id', 'reply-' || gen_random_uuid()::text, 'created_at', now());
  update public.communityposts set replies = coalesce(replies, '[]'::jsonb) || jsonb_build_array(v_reply) where id = p_post_id;
  update public.posts          set replies = coalesce(replies, '[]'::jsonb) || jsonb_build_array(v_reply) where id = p_post_id;
  return v_reply;
end $$;

create or replace function public.delete_community_reply(p_post_id text, p_reply_id text)
returns void language plpgsql security definer set search_path = public as $$
declare v_owner text;
begin
  select r->>'userId' into v_owner
    from public.communityposts p, jsonb_array_elements(coalesce(p.replies, '[]'::jsonb)) r
   where p.id = p_post_id and r->>'id' = p_reply_id
   limit 1;
  if v_owner is null then
    select r->>'userId' into v_owner
      from public.posts p, jsonb_array_elements(coalesce(p.replies, '[]'::jsonb)) r
     where p.id = p_post_id and r->>'id' = p_reply_id
     limit 1;
  end if;
  if not (public.is_moderator() or public.can_act_as(v_owner)) then
    raise exception 'Only the author or a moderator can delete this reply';
  end if;
  update public.communityposts
     set replies = coalesce((select jsonb_agg(r) from jsonb_array_elements(replies) r where r->>'id' <> p_reply_id), '[]'::jsonb)
   where id = p_post_id;
  update public.posts
     set replies = coalesce((select jsonb_agg(r) from jsonb_array_elements(replies) r where r->>'id' <> p_reply_id), '[]'::jsonb)
   where id = p_post_id;
end $$;

create or replace function public.like_community_post(p_post_id text)
returns integer language plpgsql security definer set search_path = public as $$
declare v_likes integer;
begin
  if public.my_profile_id() is null then raise exception 'Please sign in first'; end if;
  update public.communityposts set likes = coalesce(likes, 0) + 1 where id = p_post_id returning likes into v_likes;
  update public.posts          set likes = coalesce(likes, 0) + 1 where id = p_post_id;
  return coalesce(v_likes, 0);
end $$;

-- Delete my own account: anonymize what I wrote, remove my child profiles,
-- my profile and my sign-in.
create or replace function public.delete_my_account()
returns void language plpgsql security definer set search_path = public as $$
declare
  v_me text := public.my_profile_id();
  v_ids text[];
  v_auth uuid[];
begin
  if v_me is null then raise exception 'Please sign in first'; end if;

  select array_agg(id), array_agg(auth_id) filter (where auth_id is not null)
    into v_ids, v_auth
    from public.users
   where id = v_me
      or (lower(coalesce(role, '')) = 'student' and coalesce("parentId", parentid) = v_me);

  update public.curriculum_reviews set "userId" = 'former-grove-parent', "userName" = 'Former Grove Parent' where "userId" = any(v_ids);
  update public.fieldtrip_reviews  set "userId" = 'former-grove-parent', "userName" = 'Former Grove Parent' where "userId" = any(v_ids);
  update public.curricula          set "userId" = 'former-grove-parent' where "userId" = any(v_ids);
  update public.fieldtrips         set "userId" = 'former-grove-parent' where "userId" = any(v_ids);
  update public.businessads        set "userId" = 'former-grove-parent', owner = 'Former Grove Parent' where "userId" = any(v_ids);
  update public.communityposts     set "userId" = 'former-grove-parent', author = 'Former Grove Parent' where "userId" = any(v_ids);
  update public.posts              set "userId" = 'former-grove-parent', author = 'Former Grove Parent' where "userId" = any(v_ids);

  -- A co-parent who joined this household keeps their account, as a household of their own
  update public.users set "parentId" = null, parentid = null
   where lower(coalesce(role, '')) <> 'student' and coalesce("parentId", parentid) = v_me;

  delete from public.users where id = any(v_ids);
  if v_auth is not null then
    delete from auth.users where id = any(v_auth);
  end if;
end $$;

-- Who may call what
revoke execute on function public.handle_auth_user() from public, anon, authenticated;
revoke execute on function public.protect_user_columns() from public, anon, authenticated;
revoke execute on function public.add_child_profile(text, text) from public, anon;
revoke execute on function public.link_co_parent(text) from public, anon;
revoke execute on function public.add_community_reply(text, jsonb) from public, anon;
revoke execute on function public.delete_community_reply(text, text) from public, anon;
revoke execute on function public.like_community_post(text) from public, anon;
revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.add_child_profile(text, text) to authenticated;
grant execute on function public.link_co_parent(text) to authenticated;
grant execute on function public.add_community_reply(text, jsonb) to authenticated;
grant execute on function public.delete_community_reply(text, text) to authenticated;
grant execute on function public.like_community_post(text) to authenticated;
grant execute on function public.delete_my_account() to authenticated;
grant execute on function public.site_counts() to anon, authenticated;
grant execute on function public.curriculum_rating_summary() to anon, authenticated;

commit;

-- =========================================================================
-- AFTER RUNNING: make yourself the one site owner (do this by hand)
--
-- 1. On the live site, register (or sign in with "Forgot password") using the
--    email you want as the owner account, and confirm the email.
-- 2. Then run this, with your email in place of OWNER_EMAIL_HERE:
--
--   update public.users
--      set role = 'Admin', "assignedRoles" = array['Admin','Moderator','Parent']
--    where auth_id = (select id from auth.users where lower(email) = lower('OWNER_EMAIL_HERE'));
--
-- 3. Check that exactly one account is an owner:
--
--   select id, email, role, "assignedRoles", auth_id is not null as can_sign_in
--     from public.users order by role;
-- =========================================================================
