import { and, count, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.js';
import { postComments, postLikes, users } from '../db/schema.js';

export async function getPostEngagement(kind, postId, userId) {
  const ids = Array.isArray(postId) ? postId : [postId];
  const emptyCounts = new Map();
  const emptyComments = new Map();
  if (!ids.length) return { counts: emptyCounts, comments: emptyComments };

  const likes = await db
    .select({ postId: postLikes.postId, count: count() })
    .from(postLikes)
    .where(and(eq(postLikes.postType, kind), inArray(postLikes.postId, ids)))
    .groupBy(postLikes.postId);

  const userLikes = userId
    ? await db
        .select()
        .from(postLikes)
        .where(and(eq(postLikes.postType, kind), inArray(postLikes.postId, ids), eq(postLikes.userId, userId)))
    : [];

  const comments = await db
    .select()
    .from(postComments)
    .where(and(eq(postComments.postType, kind), inArray(postComments.postId, ids)));

  const commentUserIds = [...new Set(comments.map((c) => c.userId))];
  const commentUsers = commentUserIds.length
    ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, commentUserIds))
    : [];

  const likedSet = new Set(userLikes.map((l) => l.postId));
  const counts = new Map();
  for (const id of ids) counts.set(id, { likes: 0, comments: 0, liked: likedSet.has(id) });
  for (const like of likes) {
    const entry = counts.get(like.postId);
    if (entry) entry.likes = Number(like.count);
  }

  const byPost = new Map();
  for (const comment of comments) {
    const list = byPost.get(comment.postId) || [];
    list.push(comment);
    byPost.set(comment.postId, list);
  }

  const summaries = new Map();
  for (const [id, list] of byPost) {
    summaries.set(
      id,
      list.slice(-20).map((c) => ({
        id: c.id,
        body: c.body,
        name: commentUsers.find((u) => u.id === c.userId)?.name || 'Reader',
        createdAt: c.createdAt,
        mine: c.userId === userId,
      }))
    );
    const entry = counts.get(id);
    if (entry) entry.comments = list.length;
  }

  return { counts, comments: summaries };
}
