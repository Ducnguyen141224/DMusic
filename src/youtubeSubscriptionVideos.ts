import type { YtVideo } from "./backend";

export function mergeSubscriptionChannelVideos(
  channelVideos: YtVideo[],
  feedMatches: YtVideo[],
  channelLiveOrder: number,
  feedLiveOrder: number,
): YtVideo[] {
  if (!channelVideos.length) return feedMatches;
  const byId = new Map(channelVideos.map((v) => [v.id, v]));
  for (const video of feedMatches) {
    const channel = byId.get(video.id);
    if (!channel) {
      byId.set(video.id, video);
      continue;
    }
    // A duration-less RSS entry does not confirm a livestream has ended.
    const feedHasLiveEvidence = video.isLive || video.duration > 0;
    const channelHasLiveEvidence = channel.isLive || channel.duration > 0;
    const preferFeedEvidence =
      feedHasLiveEvidence && (!channelHasLiveEvidence || feedLiveOrder > channelLiveOrder);
    byId.set(video.id, {
      ...channel,
      isLive: preferFeedEvidence ? video.isLive : channel.isLive,
      duration: channel.duration || video.duration,
      publishedAt: channel.publishedAt ?? video.publishedAt,
      channelAvatar: channel.channelAvatar || video.channelAvatar,
    });
  }
  return Array.from(byId.values()).sort((a, b) => {
    if (a.isLive !== b.isLive) return a.isLive ? -1 : 1;
    return (b.publishedAt ?? 0) - (a.publishedAt ?? 0);
  });
}
