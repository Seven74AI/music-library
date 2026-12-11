import { useEffect } from "react";
import { useOptionalPartyRoom } from "#app/features/party-room/party-room-provider.tsx";
import { useTrackVideo } from "./track-video-provider";

/**
 * Tells the video host whether this device is seated in an open Party Room (C2, arch AD-7).
 * `PartyRoomProvider` sits inside the player and video providers, so the host cannot read the
 * room itself: this bridge renders inside it. Seated, the sound switch is not shown and any video
 * sound is handed back to the track.
 */
export function TrackVideoRoomBridge() {
  const party = useOptionalPartyRoom();
  const setInRoom = useTrackVideo()?.setInRoom;
  const seated = party?.room?.status === "open";
  useEffect(() => {
    setInRoom?.(seated);
  }, [seated, setInRoom]);
  useEffect(() => () => setInRoom?.(false), [setInRoom]);
  return null;
}
