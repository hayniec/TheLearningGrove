import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || 'https://amillvpnviaymjbfunep.supabase.co';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFtaWxsdnBudmlheW1qYmZ1bmVwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODUxOTIwNTgsImV4cCI6MjEwMDc2ODA1OH0.LVAlU8mlQLZ3nWfa-G3XcivMixdQbb0HvHhhJzZ1W4Q';

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

// --- AUTHENTICATION (Supabase Auth) ---
// Passwords are checked by Supabase Auth on the server. The browser never
// sees or stores a password hash, and roles come from the database.

export async function getCurrentProfile() {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return null;
  const { data, error } = await supabase
    .from('users')
    .select('*')
    .eq('auth_id', session.user.id)
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

export async function signInWithEmail(email, password) {
  const { error } = await supabase.auth.signInWithPassword({
    email: (email || '').trim().toLowerCase(),
    password
  });
  if (error) throw new Error('Incorrect email or password.');
  const profile = await getCurrentProfile();
  if (!profile) {
    throw new Error('Your account is not finished yet. Please confirm your email address, then sign in again.');
  }
  return profile;
}

export async function registerParent({ email, password, name }) {
  const { data, error } = await supabase.auth.signUp({
    email: (email || '').trim().toLowerCase(),
    password,
    options: {
      data: { name },
      emailRedirectTo: window.location.origin
    }
  });
  if (error) throw error;
  // When email confirmation is on, there is no session until the email is confirmed.
  if (!data.session) return null;
  return await getCurrentProfile();
}

export async function signOutUser() {
  await supabase.auth.signOut();
}

export async function sendPasswordReset(email) {
  const { error } = await supabase.auth.resetPasswordForEmail((email || '').trim().toLowerCase(), {
    redirectTo: window.location.origin
  });
  if (error) throw error;
}

export async function setNewPassword(newPassword) {
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) throw error;
}

export function onAuthChange(callback) {
  const { data } = supabase.auth.onAuthStateChange((event, session) => callback(event, session));
  return () => data.subscription.unsubscribe();
}

// Real counts for the home page (works for guests too)
export async function getSiteCounts() {
  const { data, error } = await supabase.rpc('site_counts');
  if (error) {
    console.warn('getSiteCounts warning:', error);
    return null;
  }
  return data;
}

// --- CURRICULA ---
export async function getCurricula() {
  const localCurricula = JSON.parse(localStorage.getItem('grove_custom_curricula') || '[]');
  const defaultSampleCurricula = [
    {
      id: 'beast-academy-math',
      name: 'Beast Academy Math',
      subject: 'Math',
      delivery: 'hybrid',
      grouping: 'grade',
      cost: '$$',
      rating: 5,
      favoritePart: 'Graphic novel comic books that make high-level problem solving feel like a fun puzzle!',
      answerKey: 'provided',
      methodology: 'mastery',
      onlineResources: true,
      selfPaced: true,
      classParticipation: false,
      worldview: 'secular',
      videos: true,
      description: 'A challenging, comic-book based math curriculum designed by Art of Problem Solving for grades 2 through 5.',
      gradeLevels: ['2nd Grade', '3rd Grade', '4th Grade', '5th Grade'],
      userId: 'admin-1'
    },
    {
      id: 'math-u-see',
      name: 'Math-U-See (Steve Demme)',
      subject: 'Math',
      delivery: 'textbook',
      grouping: 'mastery',
      cost: '$$$',
      rating: 5,
      favoritePart: 'Tactile block manipulatives and video instruction for mastery learning.',
      answerKey: 'provided',
      methodology: 'mastery',
      onlineResources: true,
      selfPaced: true,
      classParticipation: false,
      worldview: 'faith-based',
      videos: true,
      description: 'A multi-sensory, mastery-based math program that uses color-coded integer blocks to make abstract concepts visual.',
      gradeLevels: ['Kindergarten', '1st Grade', '2nd Grade', '3rd Grade', '4th Grade', '5th Grade', 'Middle School'],
      userId: 'admin-1'
    },
    {
      id: 'mystery-science',
      name: 'Mystery Science',
      subject: 'Science',
      delivery: 'online',
      grouping: 'grade',
      cost: '$$',
      rating: 5,
      favoritePart: 'Hands-on experiments with everyday household materials and engaging video mysteries.',
      answerKey: 'provided',
      methodology: 'unit-study',
      onlineResources: true,
      selfPaced: true,
      classParticipation: true,
      worldview: 'secular',
      videos: true,
      description: 'Open-and-go science mystery lessons featuring short video clips and interactive experiments.',
      gradeLevels: ['Kindergarten', '1st Grade', '2nd Grade', '3rd Grade', '4th Grade', '5th Grade'],
      userId: 'admin-2'
    }
  ];

  let dbCurricula = [];
  try {
    const { data, error } = await supabase.from('curricula').select('*');
    if (!error && data && data.length > 0) {
      dbCurricula = data.map(r => ({
        ...r,
        onlineResources: !!r.onlineResources,
        selfPaced: !!r.selfPaced,
        classParticipation: !!r.classParticipation,
        videos: !!r.videos,
        gradeLevels: typeof r.gradeLevels === 'string' ? r.gradeLevels.split(',').filter(Boolean) : (r.gradeLevels || [])
      }));
    }
  } catch (err) {
    console.warn("getCurricula exception:", err);
  }

  const mergedMap = new Map();
  defaultSampleCurricula.forEach(c => mergedMap.set(c.id, c));
  dbCurricula.forEach(c => mergedMap.set(c.id, c));
  localCurricula.forEach(c => mergedMap.set(c.id, c));

  // Ratings come only from parent reviews. A curriculum with no reviews has
  // no rating, instead of the 5 stars its entry was created with.
  let summaryById = new Map();
  try {
    const { data, error } = await supabase.rpc('curriculum_rating_summary');
    if (!error && data) {
      summaryById = new Map(data.map(r => [r.curriculumId, r]));
    }
  } catch (err) {
    console.warn("curriculum_rating_summary exception:", err);
  }

  return Array.from(mergedMap.values()).map(c => {
    const summary = summaryById.get(c.id);
    return {
      ...c,
      rating: summary ? Number(summary.avg_rating) : null,
      reviewCount: summary ? Number(summary.review_count) : 0
    };
  });
}

export async function getCurriculumReviews(curriculumId) {
  const localReviews = JSON.parse(localStorage.getItem(`grove_reviews_${curriculumId}`) || '[]');
  let dbReviews = [];
  try {
    const { data, error } = await supabase
      .from('curriculum_reviews')
      .select('*')
      .eq('curriculumId', curriculumId)
      .order('createdAt', { ascending: false });
    if (!error && data) dbReviews = data;
  } catch (err) {
    console.warn("getCurriculumReviews exception:", err);
  }

  const defaultSampleReviews = [];

  const map = new Map();
  defaultSampleReviews.forEach(r => map.set(r.id, r));
  dbReviews.forEach(r => map.set(r.id, r));
  localReviews.forEach(r => map.set(r.id, r));
  return Array.from(map.values()).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export async function addCurriculum(item) {
  const id = item.name.toLowerCase().replace(/[^a-z0-9]/g, '-') + '-' + Date.now().toString().slice(-4);
  const rating = Number(item.rating);
  if (!item.userId) throw new Error('Please sign in to add a curriculum.');
  if (!(rating >= 1 && rating <= 5)) throw new Error('Please choose a rating from 1 to 5 stars.');

  const newCurriculumItem = {
    id,
    name: item.name,
    subject: item.subject,
    delivery: item.delivery,
    grouping: item.grouping,
    cost: item.cost,
    rating,
    favoritePart: item.favoritePart || '',
    answerKey: item.answerKey,
    methodology: item.methodology,
    onlineResources: !!item.onlineResources,
    selfPaced: !!item.selfPaced,
    classParticipation: !!item.classParticipation,
    worldview: item.worldview,
    videos: !!item.videos,
    description: item.description,
    gradeLevels: item.gradeLevels ? (Array.isArray(item.gradeLevels) ? item.gradeLevels : item.gradeLevels.split(',')) : [],
    userId: item.userId
  };

  const newReviewItem = {
    id: `review-${id}-${Date.now().toString().slice(-4)}`,
    curriculumId: id,
    userId: item.userId,
    userName: item.userName || 'Grove Parent',
    rating,
    favoritePart: item.favoritePart || '',
    description: item.description || '',
    websiteUrl: item.websiteUrl || item.purchaseUrl || '',
    createdAt: Date.now()
  };

  // Save to the database first. If the database refuses (for example the
  // person is signed out), show an error instead of keeping a local-only copy.
  const dbCurriculumPayload = {
    ...newCurriculumItem,
    gradeLevels: Array.isArray(newCurriculumItem.gradeLevels) ? newCurriculumItem.gradeLevels.join(',') : newCurriculumItem.gradeLevels
  };
  const { error: currErr } = await supabase.from('curricula').insert([dbCurriculumPayload]);
  if (currErr) throw currErr;

  const { error: revErr } = await supabase.from('curriculum_reviews').insert([newReviewItem]);
  if (revErr) throw revErr;

  return newCurriculumItem;
}

export async function addCurriculumReview(curriculumId, reviewItem) {
  const id = `review-${curriculumId}-${Date.now().toString().slice(-4)}`;
  const newReview = {
    id,
    curriculumId,
    userId: reviewItem.userId,
    userName: reviewItem.userName || 'Grove Parent',
    rating: Number(reviewItem.rating),
    favoritePart: reviewItem.favoritePart || '',
    description: reviewItem.description || '',
    websiteUrl: reviewItem.websiteUrl || reviewItem.purchaseUrl || '',
    createdAt: Date.now()
  };

  if (!newReview.userId) throw new Error('Please sign in to write a review.');
  if (!(newReview.rating >= 1 && newReview.rating <= 5)) throw new Error('Please choose a rating from 1 to 5 stars.');

  const { error } = await supabase.from('curriculum_reviews').insert([newReview]);
  if (error) throw error;

  return newReview;
}

// --- SITE OWNER IDENTIFICATION ---
// These checks only decide what the screen shows. The database rules in
// supabase/migrations decide what each account may actually do, so editing
// the browser's copy of the user cannot grant more access.
export function isSiteOwner(user) {
  if (!user) return false;
  const role = (user.role || '').toLowerCase();
  if (role === 'admin' || role === 'siteowner' || role === 'owner') return true;
  if (user.isSiteOwner || user.isAdmin) return true;
  if (user.assignedRoles && user.assignedRoles.some(r => ['admin', 'siteowner', 'owner'].includes((r || '').toLowerCase()))) return true;
  return false;
}

export function isModeratorOrOwner(user, resourceUserId = null) {
  if (!user) return false;
  if (isSiteOwner(user)) return true;

  const role = (user.role || '').toLowerCase();
  if (role === 'moderator' || role === 'admin' || role === 'owner') return true;

  if (user.assignedRoles && user.assignedRoles.some(r => ['moderator', 'admin', 'siteowner', 'owner'].includes((r || '').toLowerCase()))) {
    return true;
  }

  if (resourceUserId && (user.id === resourceUserId || user.email === resourceUserId)) {
    return true;
  }

  return false;
}

// --- FIELD TRIPS ---
export async function getFieldTrips() {
  const localTrips = JSON.parse(localStorage.getItem('grove_custom_fieldtrips') || '[]');
  let dbTrips = [];
  try {
    const { data, error } = await supabase.from('fieldtrips').select('*');
    if (!error && data && data.length > 0) {
      dbTrips = data;
    }
  } catch (err) {
    console.warn("getFieldTrips exception:", err);
  }

  const defaultSampleFieldTrips = [];

  const merged = [...localTrips, ...dbTrips];
  if (merged.length === 0) return defaultSampleFieldTrips;

  const map = new Map();
  defaultSampleFieldTrips.forEach(t => map.set(t.id, t));
  merged.forEach(t => map.set(t.id, t));
  return Array.from(map.values());
}

export async function addFieldTrip(item) {
  const id = item.name.toLowerCase().replace(/[^a-z0-9]/g, '-') + '-' + Date.now().toString().slice(-4);
  const dbUserId = (item.userId && !item.userId.startsWith('parent-') && !item.userId.startsWith('student-') && !item.userId.startsWith('sub-'))
    ? item.userId
    : null;

  const newItem = { 
    ...item, 
    id, 
    cost: item.cost ? item.cost.slice(0, 30) : 'Free',
    userId: dbUserId 
  };

  if (!newItem.userId) throw new Error('Please sign in to share a field trip.');

  const { error } = await supabase.from('fieldtrips').insert([newItem]);
  if (error) {
    console.warn("addFieldTrip insert warning, attempting short cost fallback:", error);
    const fallbackItem = { ...newItem, cost: (item.cost || 'Free').slice(0, 10) };
    const { error: err2 } = await supabase.from('fieldtrips').insert([fallbackItem]);
    if (err2) throw err2;
  }
  return newItem;
}

// --- BUSINESS ADS ---
export async function getBusinessAds() {
  const localAds = JSON.parse(localStorage.getItem('grove_custom_ads') || '[]');
  const defaultSampleAds = [];

  let dbAds = [];
  try {
    const { data, error } = await supabase.from('businessads').select('*');
    if (!error && data && data.length > 0) {
      dbAds = data;
    }
  } catch (err) {
    console.warn("getBusinessAds exception:", err);
  }

  const merged = [...localAds, ...dbAds];
  if (merged.length === 0) return defaultSampleAds;

  const map = new Map();
  defaultSampleAds.forEach(a => map.set(a.id, a));
  merged.forEach(a => map.set(a.id, a));
  return Array.from(map.values());
}

export async function addBusinessAd(item) {
  const id = item.businessName.toLowerCase().replace(/[^a-z0-9]/g, '-') + '-' + Date.now().toString().slice(-4);
  const newItem = { ...item, id };
  if (!newItem.userId) throw new Error('Please sign in to list a business.');
  const { error } = await supabase.from('businessads').insert([newItem]);
  if (error) throw error;
  return newItem;
}

// --- RESOURCES ---
export async function getResources() {
  const defaultSampleResources = [
    {
      id: 'res-khan-academy',
      name: 'Khan Academy Homeschool Math & Science',
      subject: 'Math',
      cost: 'free',
      link: 'https://www.khanacademy.org',
      description: 'Comprehensive 100% free video courses, practice exercises, and mastery tracking across Pre-K through AP calculus and physics.',
      type: 'website',
      approved: true,
      submittedBy: 'Sarah Jenkins',
      submittedByEmail: 'sarah.jenkins@example.com',
      createdAt: 1785200000000
    }
  ];

  try {
    const { data, error } = await supabase.from('resources').select('*');
    if (!error && data && data.length > 0) return data;
  } catch (err) {
    console.warn("getResources exception:", err);
  }
  return defaultSampleResources;
}



export async function addResource(item) {
  const id = item.name.toLowerCase().replace(/[^a-z0-9]/g, '-') + '-' + Date.now().toString().slice(-4);
  const newItem = { 
    ...item, 
    id, 
    userId: item.userId,
    approved: item.approved !== undefined ? !!item.approved : false
  };
  const { error } = await supabase.from('resources').insert([newItem]);
  if (error) throw error;
  return newItem;
}

// --- COMMUNITY POSTS ---
export async function getPosts() {
  const { data, error } = await supabase
    .from('posts')
    .select('*')
    .order('timestamp', { ascending: false });
  if (error) throw error;
  return data;
}

export async function addPost(item) {
  const id = 'post-' + Date.now().toString() + '-' + Math.floor(Math.random() * 1000).toString();
  const newItem = { 
    ...item, 
    id, 
    timestamp: new Date().toISOString(),
    userId: item.userId
  };
  const { error } = await supabase.from('posts').insert([newItem]);
  if (error) throw error;
  return newItem;
}

// --- USER PROFILES ---
// Returns a profile the signed-in person is allowed to see (their own,
// their household's, or anyone's for a site owner). Guests get nothing.
export async function getUserByEmail(email) {
  if (!email) return null;
  const cleanEmail = email.trim().toLowerCase();
  const { data, error } = await supabase
    .from('users')
    .select('*')
    .ilike('email', cleanEmail)
    .maybeSingle();
  if (error) {
    console.warn("getUserByEmail DB warning:", error);
    return null;
  }
  return data || null;
}

export function getFamilyHeadId(user) {
  if (!user) return null;
  return user.parentId || user.parentid || user.id;
}

export async function getSubUsers(parentUserOrId) {
  let targetId = typeof parentUserOrId === 'object' ? getFamilyHeadId(parentUserOrId) : parentUserOrId;
  let { data, error } = await supabase
    .from('users')
    .select('*')
    .eq('parentId', targetId)
    .eq('role', 'Student');

  if (error) {
    const res2 = await supabase
      .from('users')
      .select('*')
      .eq('parentid', targetId)
      .eq('role', 'Student');
    data = res2.data;
  }
  return data || [];
}

export async function getCoParents(parentUser) {
  const familyHeadId = getFamilyHeadId(parentUser);
  let { data, error } = await supabase
    .from('users')
    .select('*')
    .or(`id.eq.${familyHeadId},parentId.eq.${familyHeadId}`)
    .eq('role', 'Parent');

  if (error) {
    const res2 = await supabase
      .from('users')
      .select('*')
      .or(`id.eq.${familyHeadId},parentid.eq.${familyHeadId}`)
      .eq('role', 'Parent');
    data = res2.data;
  }
  return data || [];
}

export async function linkCoParent(currentParentUser, coParentEmail) {
  const { data, error } = await supabase.rpc('link_co_parent', { p_email: coParentEmail });
  if (error) throw new Error(error.message || 'Could not link that co-parent.');
  return data;
}

export async function createSubUser(parentUserOrId, subUser) {
  const { data: profile, error } = await supabase.rpc('add_child_profile', {
    p_name: subUser.name,
    p_email: subUser.email
  });
  if (error) throw new Error(error.message || 'Could not add the child profile.');

  // Optional: give the child their own sign-in. This uses a separate client
  // that does not save a session, so the parent stays signed in. The child's
  // sign-in is linked to the profile above once the email is confirmed.
  if (subUser.password) {
    const childAuth = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'grove-child-signup' }
    });
    const { error: signUpErr } = await childAuth.auth.signUp({
      email: subUser.email.trim().toLowerCase(),
      password: subUser.password,
      options: { data: { name: subUser.name }, emailRedirectTo: window.location.origin }
    });
    if (signUpErr) {
      console.warn('Child sign-in was not created:', signUpErr);
      return { ...profile, signInWarning: signUpErr.message };
    }
  }
  return profile;
}

// --- PENDING RESOURCES MODERATION ---
export async function getPendingResources() {
  const { data, error } = await supabase
    .from('resources')
    .select('*')
    .eq('approved', false);
  if (error) throw error;
  return data;
}

export async function approveResource(resourceId) {
  const { data, error } = await supabase
    .from('resources')
    .update({ approved: true })
    .eq('id', resourceId)
    .select()
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function rejectResource(resourceId) {
  const { data: existing, error: getErr } = await supabase
    .from('resources')
    .select('*')
    .eq('id', resourceId)
    .maybeSingle();
  if (getErr) throw getErr;

  const { error: delErr } = await supabase
    .from('resources')
    .delete()
    .eq('id', resourceId);
  if (delErr) throw delErr;

  return existing;
}

// --- COMMUNITY DISCUSSION BOARD ---
export async function getCommunityPosts() {
  const localPosts = JSON.parse(localStorage.getItem('grove_custom_posts') || '[]');
  let dbPosts = [];
  try {
    const { data, error } = await supabase
      .from('communityposts')
      .select('*')
      .order('created_at', { ascending: false });

    if (!error && data && data.length > 0) {
      dbPosts = data;
    }
  } catch (err) {
    console.warn("getCommunityPosts exception:", err);
  }

  const defaultSamplePosts = [];

  const merged = [...localPosts, ...dbPosts];
  if (merged.length === 0) return defaultSamplePosts;

  const map = new Map();
  defaultSamplePosts.forEach(p => map.set(p.id, p));
  merged.forEach(p => map.set(p.id, p));
  return Array.from(map.values());
}

export async function createCommunityPost(post) {
  const newPost = {
    id: 'post-' + Date.now().toString() + '-' + Math.floor(Math.random() * 1000).toString(),
    ...post,
    likes: 0,
    replies: [],
    created_at: new Date().toISOString()
  };

  // The board reads from communityposts. Save there first and report a refusal.
  const { error } = await supabase.from('communityposts').insert([newPost]);
  if (error) throw error;

  // Older copy kept for compatibility with earlier builds
  const { error: legacyErr } = await supabase.from('posts').insert([newPost]);
  if (legacyErr) console.warn("insert into posts warning:", legacyErr);

  return newPost;
}

export async function addCommunityReply(postId, reply) {
  const { data, error } = await supabase.rpc('add_community_reply', { p_post_id: postId, p_reply: reply });
  if (error) throw error;
  return data;
}

export async function likeCommunityPost(postId, currentLikes) {
  const { data, error } = await supabase.rpc('like_community_post', { p_post_id: postId });
  if (error) {
    console.warn("likeCommunityPost warning:", error);
    return currentLikes || 0;
  }
  return data;
}

export async function flagCommunityPost(postId, reason, flaggedBy = null) {
  await flagContentItem('post', postId, reason, flaggedBy);
  return true;
}

// --- DISCUSSION REQUESTS FOR MODERATORS ---
export async function requestCommunityDiscussion(requestData) {
  const newRequest = {
    id: 'req-' + Date.now().toString() + '-' + Math.floor(Math.random() * 1000).toString(),
    ...requestData,
    status: 'pending',
    created_at: new Date().toISOString()
  };
  const { error } = await supabase.from('discussion_requests').insert([newRequest]);
  if (error) console.warn("requestCommunityDiscussion DB warning:", error);
  return newRequest;
}

export async function getDiscussionRequests() {
  const { data, error } = await supabase
    .from('discussion_requests')
    .select('*')
    .eq('status', 'pending')
    .order('created_at', { ascending: false });
  if (error) {
    console.warn("getDiscussionRequests DB fallback:", error);
    return [];
  }
  return data || [];
}

export async function approveDiscussionRequest(requestId, requestObj) {
  const { error: reqErr } = await supabase
    .from('discussion_requests')
    .update({ status: 'approved' })
    .eq('id', requestId);
  if (reqErr) console.warn("approveDiscussionRequest update warning:", reqErr);

  const newPost = await createCommunityPost({
    author: requestObj.author || 'Parent Member',
    role: requestObj.role || 'PARENT',
    title: requestObj.title,
    category: requestObj.category,
    categoryLabel: requestObj.categoryLabel || 'General',
    content: requestObj.content,
    tags: requestObj.tags || [],
    userId: requestObj.userId || null
  });

  return newPost;
}

// --- ACCOUNT & PROFILE DELETION ---
export async function deleteSubUser(childId) {
  try {
    const { error } = await supabase.from('users').delete().eq('id', childId);
    if (error) console.warn("deleteSubUser DB warning:", error);
  } catch (err) {
    console.warn("deleteSubUser exception:", err);
  }
  return true;
}

export async function deleteUserAccount() {
  const { error } = await supabase.rpc('delete_my_account');
  if (error) throw new Error(error.message || 'Could not delete the account.');
  localStorage.removeItem('grove_custom_users');
  await supabase.auth.signOut();
  return true;
}

// --- MODERATION DELETION FUNCTIONS ---
export async function deleteFieldTrip(tripId) {
  try {
    const { error } = await supabase.from('fieldtrips').delete().eq('id', tripId);
    if (error) console.warn("deleteFieldTrip DB warning:", error);
  } catch (err) {
    console.warn("deleteFieldTrip exception:", err);
  }
  const existingLocal = JSON.parse(localStorage.getItem('grove_custom_fieldtrips') || '[]');
  localStorage.setItem('grove_custom_fieldtrips', JSON.stringify(existingLocal.filter(t => t.id !== tripId)));
  return true;
}

export async function deleteCommunityReply(postId, replyId) {
  const existingLocal = JSON.parse(localStorage.getItem('grove_custom_posts') || '[]');
  const updatedLocal = existingLocal.map(p => p.id === postId ? { ...p, replies: (p.replies || []).filter(r => r.id !== replyId) } : p);
  localStorage.setItem('grove_custom_posts', JSON.stringify(updatedLocal));

  const { error } = await supabase.rpc('delete_community_reply', { p_post_id: postId, p_reply_id: replyId });
  if (error) throw error;
  return true;
}

export async function deleteCommunityPost(postId) {
  try {
    const { error } = await supabase.from('communityposts').delete().eq('id', postId);
    if (error) console.warn("deleteCommunityPost DB warning:", error);
  } catch (err) {
    console.warn("deleteCommunityPost exception:", err);
  }
  try {
    const { error } = await supabase.from('posts').delete().eq('id', postId);
    if (error) console.warn("deletePost DB warning:", error);
  } catch (err) {
    console.warn("deletePost exception:", err);
  }
  const existingLocal = JSON.parse(localStorage.getItem('grove_custom_posts') || '[]');
  localStorage.setItem('grove_custom_posts', JSON.stringify(existingLocal.filter(p => p.id !== postId)));
  return true;
}

export async function deleteCurriculum(curriculumId) {
  try {
    const { error } = await supabase.from('curricula').delete().eq('id', curriculumId);
    if (error) console.warn("deleteCurriculum DB warning:", error);
  } catch (err) {
    console.warn("deleteCurriculum exception:", err);
  }
  const existingLocal = JSON.parse(localStorage.getItem('grove_custom_curricula') || '[]');
  localStorage.setItem('grove_custom_curricula', JSON.stringify(existingLocal.filter(c => c.id !== curriculumId)));
  return true;
}

// --- FIELD TRIP REVIEWS ---
export async function getFieldTripReviews(tripId) {
  const localReviews = JSON.parse(localStorage.getItem(`grove_trip_reviews_${tripId}`) || '[]');
  let dbReviews = [];
  try {
    const { data, error } = await supabase
      .from('fieldtrip_reviews')
      .select('*')
      .eq('tripId', tripId)
      .order('createdAt', { ascending: false });
    if (!error && data) dbReviews = data;
  } catch (err) {
    console.warn("getFieldTripReviews exception:", err);
  }

  const map = new Map();
  dbReviews.forEach(r => map.set(r.id, r));
  localReviews.forEach(r => map.set(r.id, r));
  return Array.from(map.values()).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export async function addFieldTripReview(tripId, reviewItem) {
  const id = `trip-review-${tripId}-${Date.now().toString().slice(-4)}`;
  const newReview = {
    id,
    tripId,
    userId: reviewItem.userId,
    userName: reviewItem.userName || 'Grove Parent',
    rating: Number(reviewItem.rating),
    favoritePart: reviewItem.favoritePart || '',
    description: reviewItem.description || '',
    createdAt: Date.now()
  };

  if (!newReview.userId) throw new Error('Please sign in to write a review.');
  if (!(newReview.rating >= 1 && newReview.rating <= 5)) throw new Error('Please choose a rating from 1 to 5 stars.');

  const { error } = await supabase.from('fieldtrip_reviews').insert([newReview]);
  if (error) throw error;

  return newReview;
}

export async function deleteFieldTripReview(reviewId, tripId) {
  try {
    const { error } = await supabase.from('fieldtrip_reviews').delete().eq('id', reviewId);
    if (error) console.warn("deleteFieldTripReview DB warning:", error);
  } catch (err) {
    console.warn("deleteFieldTripReview exception:", err);
  }
  if (tripId) {
    const existingLocal = JSON.parse(localStorage.getItem(`grove_trip_reviews_${tripId}`) || '[]');
    localStorage.setItem(`grove_trip_reviews_${tripId}`, JSON.stringify(existingLocal.filter(r => r.id !== reviewId)));
  }
  return true;
}

// --- CONTENT FLAGGING ---
export async function flagContentItem(itemType, itemId, reason, flaggedBy) {
  const flagObj = {
    id: `flag-${Date.now()}`,
    itemType, // 'post', 'reply', 'curriculum_review', 'trip_review'
    itemId,
    reason,
    flaggedBy: flaggedBy ? flaggedBy.name || flaggedBy.email || flaggedBy.id : 'Anonymous Parent',
    userId: flaggedBy ? flaggedBy.id : null,
    createdAt: new Date().toISOString()
  };

  const existingFlags = JSON.parse(localStorage.getItem('grove_custom_flags') || '[]');
  localStorage.setItem('grove_custom_flags', JSON.stringify([flagObj, ...existingFlags]));

  try {
    await supabase.from('content_flags').insert([flagObj]);
  } catch (err) {
    console.warn("flagContentItem DB warning, saved locally:", err);
  }

  return flagObj;
}

export async function getFlaggedContentItems() {
  const localFlags = JSON.parse(localStorage.getItem('grove_custom_flags') || '[]');
  let dbFlags = [];
  try {
    const { data, error } = await supabase.from('content_flags').select('*').order('createdAt', { ascending: false });
    if (!error && data) dbFlags = data;
  } catch (err) {
    console.warn("getFlaggedContentItems exception:", err);
  }

  const map = new Map();
  dbFlags.forEach(f => map.set(f.id, f));
  localFlags.forEach(f => map.set(f.id, f));
  return Array.from(map.values());
}

export async function deleteBusinessAd(adId) {
  try {
    const { error } = await supabase.from('businessads').delete().eq('id', adId);
    if (error) console.warn("deleteBusinessAd DB warning:", error);
  } catch (err) {
    console.warn("deleteBusinessAd exception:", err);
  }
  const existingLocal = JSON.parse(localStorage.getItem('grove_custom_ads') || '[]');
  localStorage.setItem('grove_custom_ads', JSON.stringify(existingLocal.filter(a => a.id !== adId)));
  return true;
}

export async function deleteCurriculumReview(reviewId) {
  try {
    const { error } = await supabase.from('curriculum_reviews').delete().eq('id', reviewId);
    if (error) console.warn("deleteCurriculumReview DB warning:", error);
  } catch (err) {
    console.warn("deleteCurriculumReview exception:", err);
  }
  return true;
}



// --- ADMIN & SITE OWNER ROLE MANAGEMENT ---
export async function getAllUsers() {
  const { data, error } = await supabase.from('users').select('*').order('name');
  if (error) {
    console.warn("getAllUsers warning:", error);
    return [];
  }
  return (data || []).map(u => ({ ...u, assignedRoles: u.assignedRoles || [u.role || 'Parent'] }));
}

export async function updateUserRolePermissions(userId, primaryRole, assignedRoles = [primaryRole]) {
  const { error } = await supabase
    .from('users')
    .update({ role: primaryRole, assignedRoles })
    .eq('id', userId);
  if (error) throw new Error(error.message || 'Only a site owner can change roles.');
  return { id: userId, role: primaryRole, assignedRoles };
}

// --- USER ACCOUNT & PROFILE MANAGEMENT ---
export async function updateUserProfile(userId, updates) {
  const payload = {
    name: updates.name,
    bio: updates.bio || '',
    stateRegion: updates.stateRegion || ''
  };
  const { data, error } = await supabase
    .from('users')
    .update(payload)
    .eq('id', userId)
    .select()
    .maybeSingle();
  if (error) throw error;
  return data || { id: userId, ...payload };
}

export async function changeUserPassword(currentPassword, newPassword) {
  // Confirm the current password with Supabase Auth, then set the new one.
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error("Please sign in again.");
  const { error: checkErr } = await supabase.auth.signInWithPassword({ email: session.user.email, password: currentPassword });
  if (checkErr) throw new Error("Current password does not match.");
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) throw error;
  return true;
}
