import { Router } from 'express';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.js';
import { jobPosts, postComments, postLikes, workPosts } from '../db/schema.js';
import { getUser, requireUser } from '../lib/auth.js';
import { getPostEngagement } from '../lib/social.js';
import { asyncHandler, httpError } from '../middleware/error.js';
import { assert, requireValidId, UUID, val } from '../lib/http.js';

const router = Router();

router.get('/social/engagement', asyncHandler(async (req, res) => {
  const postType = val(req.query.postType);
  const ids = String(req.query.postIds || '')
    .split(',')
    .map((id) => val(id))
    .filter((id) => id);
  const uniqueIds = [...new Set(ids)];
  assert(['work', 'job'].includes(postType), 'Invalid post type');
  assert(uniqueIds.length > 0 && uniqueIds.length <= 100, 'Choose between 1 and 100 posts');
  assert(uniqueIds.every((id) => UUID.test(id)), 'Post IDs must be valid identifiers');

  const table = postType === 'work' ? workPosts : jobPosts;
  const visibility = postType === 'work'
    ? eq(workPosts.visible, true)
    : eq(jobPosts.status, 'Open');
  const visiblePosts = await db
    .select({ id: table.id })
    .from(table)
    .where(and(visibility, inArray(table.id, uniqueIds)));
  assert(visiblePosts.length === uniqueIds.length, 'One or more posts are not publicly available', 404);

  const user = await getUser(req);
  const engagement = await getPostEngagement(postType, uniqueIds, user?.id);
  res.json({
    counts: Object.fromEntries(engagement.counts),
    comments: Object.fromEntries(engagement.comments),
  });
}));

async function postExists(postType, postId) {
  const table = postType === 'work' ? workPosts : jobPosts;
  const visibility = postType === 'work'
    ? eq(workPosts.visible, true)
    : eq(jobPosts.status, 'Open');
  const [row] = await db
    .select({ id: table.id })
    .from(table)
    .where(and(eq(table.id, postId), visibility))
    .limit(1);
  return Boolean(row);
}

router.post('/social/:postType/:postId/like', requireUser(), asyncHandler(async (req, res) => {
  const postType = val(req.params.postType);
  const postId = requireValidId(req.params.postId, 'Post not found');
  assert(['work', 'job'].includes(postType), 'Invalid post type');
  assert(await postExists(postType, postId), 'Post not found', 404);

  const [existing] = await db
    .select()
    .from(postLikes)
    .where(and(eq(postLikes.postType, postType), eq(postLikes.postId, postId), eq(postLikes.userId, req.user.id)))
    .limit(1);

  if (existing) {
    await db.delete(postLikes).where(and(
      eq(postLikes.postType, postType),
      eq(postLikes.postId, postId),
      eq(postLikes.userId, req.user.id)
    ));
  } else {
    await db
      .insert(postLikes)
      .values({ postType, postId, userId: req.user.id })
      .onConflictDoNothing({
        target: [postLikes.postType, postLikes.postId, postLikes.userId],
      });
  }

  const engagement = await getPostEngagement(postType, postId, req.user.id);
  res.json({ ok: true, likes: engagement.counts.get(postId)?.likes || 0, liked: engagement.counts.get(postId)?.liked || false });
}));

router.post('/social/:postType/:postId/comments', requireUser(), asyncHandler(async (req, res) => {
  const postType = val(req.params.postType);
  const postId = requireValidId(req.params.postId, 'Post not found');
  const body = val(req.body?.body);
  assert(['work', 'job'].includes(postType), 'Invalid post type');
  assert(body && body.length <= 1000, 'Add a comment (max 1000 characters)');
  assert(await postExists(postType, postId), 'Post not found', 404);

  const [created] = await db
    .insert(postComments)
    .values({ postType, postId, userId: req.user.id, body })
    .returning();
  res.status(201).json({ ok: true, comment: created });
}));

router.delete('/social/comments/:id', requireUser(), asyncHandler(async (req, res) => {
  const id = requireValidId(req.params.id, 'Comment not found');
  const [comment] = await db.select().from(postComments).where(eq(postComments.id, id)).limit(1);
  if (!comment) throw httpError(404, 'Comment not found');
  assert(comment.userId === req.user.id || req.user.role === 'admin', 'You can only delete your own comment', 403);
  await db.delete(postComments).where(eq(postComments.id, id));
  res.json({ ok: true });
}));

export default router;
