import { Injectable } from '@nestjs/common';
import { env } from '../../config/env.js';

export interface PublishInput {
  externalId: string; // page id / ig business id / OA id
  accessToken: string;
  caption: string;
  hashtags: string[];
  mediaUrls: string[];
  link?: string | null;
  title?: string;
}

export interface PublishResult {
  externalPostId: string;
  externalUrl?: string;
}

export class PublishError extends Error {
  constructor(message: string, public readonly retryable: boolean) {
    super(message);
  }
}

export abstract class SocialPublisher {
  abstract publish(input: PublishInput): Promise<PublishResult>;
  /** Returns a metrics snapshot, or null when unsupported. */
  metrics(_externalPostId: string, _accessToken: string): Promise<Record<string, number> | null> {
    return Promise.resolve(null);
  }
}

const fullText = (i: PublishInput) => [i.caption, i.hashtags.length ? i.hashtags.map((h) => `#${h.replace(/^#/, '')}`).join(' ') : ''].filter(Boolean).join('\n\n');

export async function graph(path: string, params: Record<string, string>, method: 'GET' | 'POST' = 'POST') {
  const url = new URL(`https://graph.facebook.com/${env().META_GRAPH_VERSION}/${path}`);
  const body = new URLSearchParams(params);
  const res = await fetch(method === 'GET' ? `${url}?${body}` : url, method === 'POST' ? { method, body } : undefined);
  const json = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: number; is_transient?: boolean } } & Record<string, unknown>;
  if (!res.ok || json.error) {
    const retryable = res.status >= 500 || res.status === 429 || json.error?.is_transient === true;
    throw new PublishError(`Meta: ${json.error?.message ?? res.statusText}`, retryable);
  }
  return json;
}

@Injectable()
export class FacebookPublisher extends SocialPublisher {
  async publish(i: PublishInput): Promise<PublishResult> {
    const message = fullText(i);
    const res = i.mediaUrls[0]
      ? await graph(`${i.externalId}/photos`, { url: i.mediaUrls[0], caption: i.link ? `${message}\n\n${i.link}` : message, access_token: i.accessToken })
      : await graph(`${i.externalId}/feed`, { message, ...(i.link ? { link: i.link } : {}), access_token: i.accessToken });
    const id = String(res.post_id ?? res.id);
    return { externalPostId: id, externalUrl: `https://www.facebook.com/${id}` };
  }

  async metrics(postId: string, token: string) {
    const r = await graph(postId, { fields: 'shares,reactions.summary(true).limit(0),comments.summary(true).limit(0)', access_token: token }, 'GET');
    const get = (k: string) => Number((r[k] as { summary?: { total_count?: number }; count?: number } | undefined)?.summary?.total_count ?? 0);
    return { reactions: get('reactions'), comments: get('comments'), shares: Number((r.shares as { count?: number } | undefined)?.count ?? 0) };
  }
}

@Injectable()
export class InstagramPublisher extends SocialPublisher {
  async publish(i: PublishInput): Promise<PublishResult> {
    if (!i.mediaUrls[0]) throw new PublishError('Instagram yêu cầu ít nhất một ảnh', false);
    const container = await graph(`${i.externalId}/media`, { image_url: i.mediaUrls[0], caption: fullText(i), access_token: i.accessToken });
    const published = await graph(`${i.externalId}/media_publish`, { creation_id: String(container.id), access_token: i.accessToken });
    const id = String(published.id);
    const info = await graph(id, { fields: 'permalink', access_token: i.accessToken }, 'GET').catch(() => ({}) as Record<string, unknown>);
    return { externalPostId: id, externalUrl: (info.permalink as string) ?? undefined };
  }

  async metrics(postId: string, token: string) {
    const r = await graph(postId, { fields: 'like_count,comments_count', access_token: token }, 'GET');
    return { likes: Number(r.like_count ?? 0), comments: Number(r.comments_count ?? 0) };
  }
}

/** Zalo OA article (Official Account must be verified and the app granted article permissions). */
@Injectable()
export class ZaloOaPublisher extends SocialPublisher {
  async publish(i: PublishInput): Promise<PublishResult> {
    const paragraphs = fullText(i).split(/\n+/).filter(Boolean).map((p) => ({ type: 'text', content: p }));
    const body = {
      type: 'normal',
      title: (i.title ?? i.caption.split('\n')[0] ?? 'Bài viết').slice(0, 150),
      author: 'Admin',
      cover: i.mediaUrls[0] ? { cover_type: 'photo', photo_url: i.mediaUrls[0], status: 'show' } : undefined,
      description: i.caption.slice(0, 300),
      body: [...(i.mediaUrls[0] ? [{ type: 'image', url: i.mediaUrls[0] }] : []), ...paragraphs, ...(i.link ? [{ type: 'text', content: i.link }] : [])],
      status: 'show',
      comment: 'show',
    };
    const res = await fetch('https://openapi.zalo.me/v2.0/article/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', access_token: i.accessToken },
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as { error?: number; message?: string; data?: { token?: string; id?: string } };
    if (!res.ok || (json.error && json.error !== 0)) {
      throw new PublishError(`Zalo OA: ${json.message ?? res.statusText}`, res.status >= 500);
    }
    return { externalPostId: String(json.data?.id ?? json.data?.token ?? '') };
  }
}
