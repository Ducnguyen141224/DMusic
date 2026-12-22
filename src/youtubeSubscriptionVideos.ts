import type { YtVideo, YtWatchDetail } from "./backend";

export function resolveWatchIsLive(
  watching: Pick<YtVideo, "id" | "isLive">,
  watchDetail: Pick<YtWatchDetail, "id" | "isLive" | "source"> | null | undefined,
): boolean {
  if (watchDetail && watchDetail.id === watching.id && watchDetail.source !== "stale_cache") {
    return Boolean(watchDetail.isLive);
  }
  return Boolean(watching.isLive || (watchDetail?.id === watching.id && watchDetail.isLive));
}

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
    const nextIsLive = preferFeedEvidence ? video.isLive : channel.isLive;
    const nextDuration = nextIsLive
      ? preferFeedEvidence
        ? video.duration
        : channel.duration
      : preferFeedEvidence
        ? video.duration || channel.duration
        : channel.duration || video.duration;
    byId.set(video.id, {
      ...channel,
      isLive: nextIsLive,
      duration: nextDuration,
      publishedAt: channel.publishedAt ?? video.publishedAt,
      channelAvatar: channel.channelAvatar || video.channelAvatar,
    });
  }
  return Array.from(byId.values()).sort((a, b) => {
    if (a.isLive !== b.isLive) return a.isLive ? -1 : 1;
    return (b.publishedAt ?? 0) - (a.publishedAt ?? 0);
  });
}
