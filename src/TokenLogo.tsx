import type { Token } from "./model";

export function TokenLogo({ token }: { token: Token }) {
  return (
    <img
      className="tokenLogo"
      src={"/assets/tokens/" + token.toLowerCase() + ".svg"}
      width={32}
      height={32}
      alt=""
    />
  );
}

export function TokenLabel({ token }: { token: Token }) {
  return (
    <span className="tokenLabel">
      <TokenLogo token={token} />
      {token}
    </span>
  );
}
