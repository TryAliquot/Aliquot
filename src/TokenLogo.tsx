import type { MixSymbol } from "./profile";

export function TokenLogo({ token }: { token: MixSymbol }) {
  return <img className="tokenLogo" src={"/assets/tokens/" + token.toLowerCase() + ".svg"} width={32} height={32} alt="" />;
}

export function TokenLabel({ token }: { token: MixSymbol }) {
  return (
    <span className="tokenLabel">
      <TokenLogo token={token} />
      {token}
    </span>
  );
}
