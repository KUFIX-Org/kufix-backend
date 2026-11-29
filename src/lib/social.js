import { and, asc, count, eq, inArray, lte, sql } from 'drizzle-orm';
import { db } from '../db/index.js';
import { postComments, postLikes, users } from '../db/schema.js';

export async function getPostEngagement(kind, postId, userId) {
  const ids = Array.isArray(postId) ? postId : [postId];
  const emptyCounts = new Map();
  const emptyComments = new Map();
  if (!ids.length) return { counts: emptyCounts, comments: emptyComments };
  if (ids.length > 100) throw new RangeError('Post engagement batch exceeds 100 posts');

  const conditions = [
    eq(postComments.postType, kind),
    inArray(postComments.postId, ids),
  ];
  const rankedComments = db
    .select({
      id: postComments.id,
      postId: postComments.postId,
      userId: postComments.userId,
      body: postComments.body,
      createdAt: postComments.createdAt,
      rowNumber: sql`row_number() over (
        partition by ${postComments.postId}
        order by ${postComments.createdAt} desc, ${postComments.id} desc
      )`.as('row_number'),
    })
    .from(postComments)
    .where(and(...conditions))
    .as('ranked_comments');

  const [likes, commentCounts, userLikes, comments] = await Promise.all([
    db
      .select({ postId: postLikes.postId, count: count() })
      .from(postLikes)
      .where(and(eq(postLikes.postType, kind), inArray(postLikes.postId, ids)))
      .groupBy(postLikes.postId),
    db
      .select({ postId: postComments.postId, count: count() })
      .from(postComments)
      .where(and(...conditions))
      .groupBy(postComments.postId),
    userId
      ? db
          .select({ postId: postLikes.postId })
          .from(postLikes)
          .where(and(
            eq(postLikes.postType, kind),
            inArray(postLikes.postId, ids),
            eq(postLikes.userId, userId)
          ))
      : [],
    db
      .select({
        id: rankedComments.id,
        postId: rankedComments.postId,
        userId: rankedComments.userId,
        body: rankedComments.body,
        createdAt: rankedComments.createdAt,
      })
      .from(rankedComments)
      .where(lte(rankedComments.rowNumber, 20))
      .orderBy(asc(rankedComments.createdAt), asc(rankedComments.id)),
  ]);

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
  for (const commentCount of commentCounts) {
    const entry = counts.get(commentCount.postId);
    if (entry) entry.comments = Number(commentCount.count);
  }

  const names = new Map(commentUsers.map((user) => [user.id, user.name]));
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
      list.map((c) => ({
        id: c.id,
        body: c.body,
        name: names.get(c.userId) || 'Reader',
        createdAt: c.createdAt,
        mine: c.userId === userId,
      }))
    );
  }

  return { counts, comments: summaries };
}
