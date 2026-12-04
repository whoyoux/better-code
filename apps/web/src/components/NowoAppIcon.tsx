// The production icon, as GitHub shows the Nowo Code app, whatever this build's channel.
import appIconUrl from "../../../../assets/prod/nowo-black-web-apple-touch-180.png";

export function NowoAppIcon(props: { readonly className?: string }) {
  return <img src={appIconUrl} alt="" className={props.className} />;
}
