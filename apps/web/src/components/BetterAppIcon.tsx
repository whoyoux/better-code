// The production icon, as GitHub shows the Better Code app, whatever this build's channel.
import appIconUrl from "../../../../assets/prod/better-black-web-apple-touch-180.png";

export function BetterAppIcon(props: { readonly className?: string }) {
  return <img src={appIconUrl} alt="" className={props.className} />;
}
