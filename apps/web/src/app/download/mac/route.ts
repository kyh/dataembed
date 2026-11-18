import { desktopRelease, downloadResponse } from "@/lib/desktop-release";

/** The Mac app's download link, here for good. Static: a release changes it only through a deploy. */
export const GET = () => downloadResponse(desktopRelease);
