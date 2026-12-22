export interface CanvasRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface CanvasTransformerAnchor extends CanvasRect {
    name: string;
}

function intersects(a: CanvasRect, b: CanvasRect): boolean {
    return (
        a.x < b.x + b.width &&
        a.x + a.width > b.x &&
        a.y < b.y + b.height &&
        a.y + a.height > b.y
    );
}

/**
 * Keep group resize handles away from cards that are not part of the selection.
 * Konva's multi-node transformer uses the union rectangle, so its corner handles
 * can otherwise sit directly on top of an unselected card.
 */
export function getUnoccludedTransformerAnchors(
    anchors: readonly CanvasTransformerAnchor[],
    unselectedNodeBounds: readonly CanvasRect[],
): string[] {
    return anchors
        .filter(
            (anchor) =>
                !unselectedNodeBounds.some((bounds) =>
                    intersects(anchor, bounds),
                ),
        )
        .map((anchor) => anchor.name);
}
