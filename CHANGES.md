# Learning Grove: security and bug fixes

Prepared December 20, 2026 against `main` at commit `dbf2e01`. On the branch `security-fixes-supabase-auth`, all code changes are already applied:
- the `src/` changes
- the new database file `supabase/migrations/20261220_secure_auth_and_rls.sql`
- the cleaned `supabase_seed.sql` and `scripts/reseed.js`

To use them in Antigravity, run `git fetch` and `git checkout security-fixes-supabase-auth`, then `npm install` and `npm run build`. Merge into `main` once you're happy with it. Nothing on the live site or in the Supabase database has been changed. Follow "Manual steps" below, in order, when you deploy.

## What I found: the three reported problems, all confirmed

### 1. The owner sign-in skips the password check (confirmed)
- `src/App.jsx` lines 963–997 (original file). If the email typed is on the owner list (`SITE_OWNER_EMAILS` in `src/supabaseClient.js` line 223), the password comparison on line 981 is skipped (`&& !isKnownAdmin`). Any password works for those emails, and the person is signed in as Site Owner.
- Lines 965–974 go further: if an owner email has no account yet, a fake Admin account is created in the browser.
- Lines 1017–1023: registering with an owner email makes the new account an Admin automatically.

### 2. Database access rules are off (confirmed by the code's design)
- `supabase_seed.sql` creates every table with no Row Level Security and no policies.
- The site can't work any other way as built. Sign-in happens in the browser. Before anyone is signed in, the site reads the `users` row, including the password hash, with the public key (`getUserByEmail`, `src/supabaseClient.js` line 418). Anyone can therefore read every member's email and password hash. They can also add, change or delete any row, including giving themselves Admin through the same call the roles panel uses (`updateUserRolePermissions`, line 1123).
- I couldn't query the live database from here, so the after-deploy test below checks it directly.

### 3. The admin password is public (confirmed)
- `supabase_seed.sql` lines 140–144 contain the admin password in plain text and its hash. `scripts/reseed.js` lines 30 and 38 contain the same hash. The GitHub repository is public, so treat that password as known to anyone. I haven't repeated it anywhere in these files.
- Passwords are stored as plain SHA-256 with no salt (`hashPassword`, `src/supabaseClient.js` line 9), so common passwords can be looked up from the hash.

### More problems I found along the way
- **The browser decides who's signed in.** On page load the site trusts whatever user object is saved in the browser (`src/App.jsx` line 199). Anyone can edit that copy to `"role": "Admin"`.
- **Map pop-ups run text as web page code.** Field trip names and descriptions go into the map pop-up as raw HTML (`src/App.jsx` lines 511–519). A trip described with a script tag would run that script for every visitor who opens the map.
- **The channel delete button crashes.** The red × beside each Community Board channel calls `handleDeleteCategory`, which doesn't exist (`src/App.jsx` line 2720). Pressing it throws an error, so it never deletes anything.
- **Saves fail silently.** Most "add" functions wrote to the browser first and ignored database errors, so a refused save looked like it worked on that one computer.

## The changes, in priority order

### 1. Real sign-in with Supabase Auth
- **Files:** `src/supabaseClient.js`, `src/App.jsx`
- **Why:** It fixes problems 1 and 3 and the browser-trust problem. Supabase checks passwords on its server, salted and hashed properly. The browser never sees a hash, and roles are read from the database on every page load.
- **What changed:**
  - New `signInWithEmail`, `registerParent`, `signOutUser`, `sendPasswordReset`, `setNewPassword` and `getCurrentProfile` functions.
  - The owner email list, the hard-coded "known admin" accounts and the old `hashPassword` are removed.
  - On page load, the user comes from the Supabase session, not from the browser's saved copy.
  - New **Forgot your password?** link, and a "Choose a new password" window that opens from the reset email (review item 14, email part).
  - Registration now notes that parent accounts are for adults 18 and over (part of review item 3), and asks for at least 8 characters.
  - Changing a password checks the current one with Supabase first.
  - Profile email is read-only now, because it's the sign-in email.
- **How to test:** see "After you deploy".

### 2. Database access rules (Row Level Security)
- **Files:** new `supabase/migrations/20261220_secure_auth_and_rls.sql`
- **Why:** Problem 2. The database itself now decides what each account may do, so editing anything in the browser can't get around it.
- **What it does:**
  - Turns on Row Level Security for all 11 tables and removes any old policies first.
  - **Guests** can read curricula, field trips, business listings and approved resources, and can send a discussion request. They can't read member profiles, reviews or board posts, which matches what the site shows guests today.
  - **Members** can add things only as themselves or as their own child profile. They can change or delete only their own items.
  - **Moderators** can delete anyone's content, approve resources and read flags.
  - **Only a site owner** can change roles, emails or family links, or see all members. A database trigger enforces this even if someone calls the database directly.
  - It creates the three tables the code already used but the old setup script never made: `fieldtrip_reviews`, `discussion_requests` and `content_flags`.
  - It removes the `password` column with the old hashes.
  - It resets every account to Parent or Student (review item 2). You then promote one owner by hand.
  - It adds small server functions the new code calls:
    - `site_counts` and `curriculum_rating_summary`, for real numbers that guests can see too
    - `add_child_profile` and `link_co_parent`
    - `add_community_reply`, `delete_community_reply` and `like_community_post`, so members can reply to and like other people's posts
    - `delete_my_account`
- **Tested:** I ran the old setup script and then this migration on a local PostgreSQL 16 copy, with a stand-in for Supabase's sign-in tables. I checked each rule:
  - A guest can't read `users` and can't add a curriculum.
  - A member can't make themselves Admin, can't post as someone else, and can't edit or delete the owner's rows.
  - The owner can change roles.
  - Replies and likes work, and replies can't be posted under someone else's name.
  - Deleting an account anonymizes that person's content and removes their sign-in.
  - The migration can run a second time without errors. A second run also demotes the owner again, though, so run it once.

### 3. Remove the leaked password from the setup files
- **Files:** `supabase_seed.sql`, `scripts/reseed.js` (whole-file replacements)
- **What changed:** The password, its hash and the owner account inserts are gone. The seed file now warns that it deletes every table. `reseed.js` no longer deletes or recreates accounts, and it reads a service key from your shell instead of falling back to a placeholder.

### 4. Map pop-up fix
- **File:** `src/App.jsx`
- **What changed:** Field trip text is escaped before it goes into the map pop-up.

### 5. Ratings come only from parent reviews (review item 4)
- **Files:** `src/supabaseClient.js`, `src/GroveDialog.jsx`, `src/grove-theme.css`, `src/App.jsx`
- **What changed:**
  - A curriculum's stars are the average of its parent reviews, with a count such as "4.5 · 3 reviews".
  - With no reviews, it shows "No reviews yet" instead of the 5.0 the entry was created with.
  - The star icons now get a size, so they actually draw.

### 6. Home page counters show real numbers (review item 5)
- **File:** `src/App.jsx`
- **What changed:** The fallbacks of 14 curricula, 6 discussions and 8 field trips are removed. The numbers come from `site_counts`, so guests see true totals. "Active Discussions" is now "Discussions".

### 7. Grade filter works (review item 7, filter part)
- **File:** `src/App.jsx`
- **What changed:** Entries store grades as words ("2nd Grade", "Middle School"), while the filter buttons are K and 1–12, so no grade button ever matched anything. The filter now translates entry grades into numbers first. Grade 7 now finds Math-U-See through "Middle School", and ranges like "K-5" or "Grades 6-8" work.

### 8. Review forms start blank and ask you to sign in first (review item 8, partly)
- **Files:** `src/App.jsx`, `src/supabaseClient.js`
- **What changed:**
  - The curriculum, field trip and trip review forms start on "Choose a rating" instead of 5 stars, and won't save without one.
  - Write Review, Share Field Trip and the trip review button open the sign-in window first for guests.
  - Saves go to the database first and show the real error if refused. Nothing is kept only in one browser anymore.
  - The other pre-selected answers on the curriculum form (Spiral, Secular, $$) are still pre-selected. That's left for the shared attribute list in review item 7.

### 9. Channel delete button removed (review item 13, first half)
- **File:** `src/App.jsx`
- **What changed:** The broken × is gone. Add channel management back later in an admin area, with a confirm step.

### 10. Child profiles and co-parents go through the database
- **Files:** `src/supabaseClient.js`, `src/App.jsx`
- **What changed:**
  - **Child profiles:** "Add Child" creates the profile on the server. The child's password is now optional. With a password, the child gets their own sign-in once they confirm the email. Without one, the parent uses Switch Profile as before.
  - **Co-parents:** linking a co-parent also happens on the server, with checks: the other account must be a parent who isn't already in a household.

## Manual steps (in this order)

1. **Change the old admin password.** Change it anywhere else you or Allison used it, starting with email accounts. It's public in the repository's history, and removing it from the file doesn't remove it from that history. Optional: make the GitHub repository private.
2. **Set up Supabase Auth.** In the Supabase dashboard, go to Authentication:
   - Make sure the Email provider is on.
   - Turn **Confirm email** on.
   - Set the **Site URL** to `https://learninggrovehub.com` and add it under Redirect URLs.
   - Optional: set the minimum password length to 8.
   - **Why confirm email matters:** old accounts link to their new sign-in by email. With confirmation on, only the real owner of an email can claim that account.
3. **Build.** Apply the patch and copy the two files, then run `npm install` and `npm run build`.
4. **Run the migration, then upload the new site right away.** Paste `20261220_secure_auth_and_rls.sql` into the Supabase SQL Editor and run it once. Then upload the new `dist/` folder to Hostinger. Between those two steps, sign-in on the old site stops working, so keep the gap short.
5. **Make yourself the owner.**
   - Register on the live site with your owner email, or use Forgot password with it, and confirm the email.
   - Run the "make yourself the one site owner" query at the bottom of the migration file, with your email filled in.
   - Run the check query below it and confirm exactly one owner.
6. **Clean up old accounts.**
   - The other existing accounts can sign in again by using "Forgot password" with their email. That links them to their old profile as a Parent.
   - Re-grant Moderator from the roles panel to anyone who should have it.
   - Delete the duplicate family record and the "Site Owner" relay account if nobody uses them. Run `select id, email, role from users order by lower(email);` to find them, and delete by `id` in the Table Editor.
7. **Commit the new build if you deploy from git.** The repository keeps a built `dist/` folder, and the one in git still holds the old sign-in code.
8. **Legacy server files.** `server.js` and `db.js` are the older Express/MySQL version. The static Hostinger setup doesn't use them, and the patch doesn't change them. If they ever run, their API has no sign-in checks, so I suggest deleting both.

## After you deploy: how to test

1. **Owner password check:** sign out, enter the owner email with a wrong password, and confirm it's refused.
2. **Guest access:**
   - As a guest, the board and reviews stay locked.
   - Write Review asks you to sign in.
   - The home numbers match the pages: 3 curricula and 0 field trips today.
3. **Database rules from the browser console:** while signed out, open the browser console on the live site and run `fetch('https://amillvpnviaymjbfunep.supabase.co/rest/v1/users?select=email', {headers:{apikey:'<anon key>'}}).then(r => r.json()).then(console.log)`, with the anon key from `src/supabaseClient.js` in place of `<anon key>`. It should show a "permission denied" error, never a list of emails.
4. **Plain parent account:**
   - Register a plain parent test account and confirm you can't see "Assign Member Roles".
   - Changing the role in the sidebar menu doesn't open admin tools that save.
   - Delete the test account from Account settings afterwards.
5. **Grade filter:** Explorer, then grade 7, shows Math-U-See.
6. **Ratings:** each curriculum shows "No reviews yet" until a parent reviews it. After you add a review, the stars draw and the count shows.
7. **Password reset:** Forgot password sends an email. The link opens the site with "Choose a New Password".
8. **Account deletion:** delete a test account and check that its sign-in is gone. In Supabase, go to Authentication, then Users.

I checked that every changed file still parses. I didn't install the project's packages or run the site in a browser, so steps 1–8 are the first real run.

## Not included yet (from the review's 20-item list)

- **Item 3:** privacy policy, terms, About, contact and community rules pages. These need your words. Only the adults-only note at registration is done.
- **Item 6:** a truly transparent logo image.
- **Item 7:** one shared list of answer choices for the filters, review form, cards and the planned questionnaire. Fixing the Math-U-See entry's data also belongs here.
- **Item 9:** the 15-question parent questionnaire, with grade, age, subjects and prep time added, plus a matches page. It's the agreed feature from December 16. Build it on top of item 7, so its answers and the review form share the same attributes.
- **Item 19:** the owner dashboard, with date range, grade and age filters, including answers that matched no curriculum. It needs a `questionnaire_responses` table readable only by `is_admin()`. Mark which answers concern children, and the privacy policy from item 3 should come first.
- **Items 10–18, 20:**
  - seed content
  - field trip dates and sign-ups
  - board titles for guests and a New Families channel
  - admin edit and hide for curricula
  - Google sign-in
  - page addresses and search engine text
  - guide pages
  - phone layout fixes
  - anonymous posting
  - Grove Plus
- **Follow-ups I noticed:**
  - Linking a co-parent doesn't ask the other parent to agree.
  - Likes aren't limited to one per person.
  - The site still keeps two copies of board posts (`posts` and `communityposts`).
  - Old browser-only copies of curricula and trips are still merged in for anyone who has them.
