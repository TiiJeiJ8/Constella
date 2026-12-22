import {
    useCanvasRoom as createFixtureRoom,
    fixtureRooms
} from '../validate-hover-preview-view-room'
export { fixtureRooms }

export function useCanvasRoom(options: { roomId: string }) {
    const room = createFixtureRoom(options)
    room.roomName.value =
        options.roomId === 'prototype-beta'
            ? '星舟试点 · 复盘'
            : '星舟试点 · 实施方案'
    Object.assign(room.awareness, {
        updateViewMode() {},
        updateHoveredNode() {}
    })
    room.refreshRoomPermissions = async () => true
    return room
}
