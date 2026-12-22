type PointerEventLike = {
    target: unknown;
    composedPath?: () => unknown[];
};

const chatTargets =
    '.chat-panel, .canvas-room-chat, [data-motion-proxy="room-chat"]';

/** Return true when a pointer press should dismiss the room chat panel. */
export function isOutsideRoomChatPointer(event: PointerEventLike): boolean {
    const path =
        typeof event.composedPath === "function"
            ? event.composedPath()
            : [event.target];
    const insideChat = path.some((target) => {
        if (!target || typeof target !== "object" || !("closest" in target))
            return false;
        const closest = (target as { closest?: (selector: string) => unknown })
            .closest;
        return (
            typeof closest === "function" &&
            Boolean(closest.call(target, chatTargets))
        );
    });
    return !insideChat;
}
