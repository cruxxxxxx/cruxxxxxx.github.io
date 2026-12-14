import { getCollection, type CollectionEntry } from 'astro:content';
import { previewImageFor, thumbUrlFor } from './media.mjs';

export type Post = CollectionEntry<'posts'>;

/** Drafts render in `astro dev` so you can preview, and are dropped from the build. */
export async function getPublishedPosts(): Promise<Post[]> {
  const posts = await getCollection('posts', ({ data }) =>
    import.meta.env.PROD ? data.draft !== true : true,
  );
  return posts.sort((a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf());
}

/** ISO-ish, to match the directory-listing look. */
export function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Two-digit month and year, e.g. "09 26". */
export function formatMonthYear(date: Date): string {
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const year = String(date.getUTCFullYear()).slice(-2);
  return `${month} ${year}`;
}

/** A post without a title is a quick note. */
export function isNote(post: Post): boolean {
  return !post.data.title;
}

/** Day-precise date for notes, month first, e.g. "10 01 26". */
export function formatDayMonthYear(date: Date): string {
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  const year = String(date.getUTCFullYear()).slice(-2);
  return `${month} ${day} ${year}`;
}

/** Plain-text start of a post body, with markdown and HTML stripped. */
export function excerpt(post: Post, maxLength = 60): string {
  const text = (post.body ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > maxLength ? `${text.slice(0, maxLength).trimEnd()}…` : text;
}

/** What to call a post in a page title, the pager or the feed. */
export function postLabel(post: Post): string {
  return post.data.title ?? (excerpt(post) || formatDayMonthYear(post.data.pubDate));
}

// Any image or video URL, however the body holds it: ![](…), <img src="…">, or bare.
const BODY_MEDIA_URL = /https?:\/\/[^\s"')<>]+?\.(?:jpe?g|png|webp|gif|avif|mp4|webm|mov|m4v)(?=[\s"')<>|?#]|$)/i;

/**
 * The list's thumbnail: the cover, else the first photo (or video's poster)
 * in the body. Its small square copy when that's been made, else the photo.
 */
export async function thumbnailFor(post: Post): Promise<string | undefined> {
  const firstInBody = (post.body ?? '').match(BODY_MEDIA_URL)?.[0];
  const photo = previewImageFor(post.data.cover ?? firstInBody);
  if (!photo) {
    return undefined;
  }
  const thumb = thumbUrlFor(photo);
  return (await isOnline(thumb)) ? thumb : photo;
}

const onlineChecks = new Map<string, Promise<boolean>>();

// once per URL per build: the blog home and every tag page list the same posts
function isOnline(url: string): Promise<boolean> {
  if (!onlineChecks.has(url)) {
    onlineChecks.set(url, fetch(url, { method: 'HEAD' }).then((response) => response.ok, () => false));
  }
  return onlineChecks.get(url)!;
}
