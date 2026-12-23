/**
 * Nothing, deliberately.
 *
 * The root layout's loading screen is a centred spinner and the word
 * Loading. These routes are streamed into a hidden frame and printed, so
 * that shell is a page of paper reading "Loading…" if the print lands
 * before the slip does. An empty shell at worst prints nothing.
 */
export default function PrintLoading() {
  return null;
}
