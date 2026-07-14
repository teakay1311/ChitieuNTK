import { beforeEach, describe, expect, it, vi } from 'vitest';

const { client, resetChannels, topics } = vi.hoisted(() => {
  type FakeChannel = {
    subscribed: boolean;
    on: () => FakeChannel;
    subscribe: () => FakeChannel;
  };

  const channels = new Map<string, FakeChannel>();
  const topicList: string[] = [];
  const fakeClient = {
    channel: (topic: string) => {
      topicList.push(topic);
      const existing = channels.get(topic);
      if (existing) return existing;
      const channel: FakeChannel = {
        subscribed: false,
        on() {
          if (channel.subscribed) throw new Error(`cannot add postgres_changes callbacks for ${topic} after subscribe()`);
          return channel;
        },
        subscribe() {
          channel.subscribed = true;
          return channel;
        },
      };
      channels.set(topic, channel);
      return channel;
    },
    removeChannel: vi.fn(),
    from: () => {
      const builder = {
        select: () => builder,
        eq: () => builder,
        order: () => Promise.resolve({ data: [], error: null }),
        maybeSingle: () => Promise.resolve({ data: null, error: null }),
      };
      return builder;
    },
  };

  return {
    client: fakeClient,
    resetChannels: () => {
      channels.clear();
      topicList.length = 0;
      fakeClient.removeChannel.mockClear();
    },
    topics: topicList,
  };
});

vi.mock('@supabase/supabase-js', () => ({ createClient: () => client }));

import { subscribeToCategories, subscribeToProfile } from './supabase';

describe('Supabase realtime subscriptions', () => {
  beforeEach(() => resetChannels());

  it('uses a unique topic for concurrent category subscribers', () => {
    expect(() => {
      subscribeToCategories('user-1', vi.fn(), vi.fn());
      subscribeToCategories('user-1', vi.fn(), vi.fn());
    }).not.toThrow();

    expect(topics).toHaveLength(2);
    expect(new Set(topics).size).toBe(2);
  });

  it('uses a unique topic for concurrent profile subscribers', () => {
    expect(() => {
      subscribeToProfile('user-1', vi.fn(), vi.fn());
      subscribeToProfile('user-1', vi.fn(), vi.fn());
    }).not.toThrow();

    expect(topics).toHaveLength(2);
    expect(new Set(topics).size).toBe(2);
  });
});
