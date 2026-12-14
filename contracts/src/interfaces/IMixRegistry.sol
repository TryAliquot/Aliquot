// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IMixRegistry
/// @notice One receive-mix per wallet. Portable across tags, links and rosters. No admin.
interface IMixRegistry {
    struct Leg {
        address asset; // Active on the allowlist at set time; HYPE legs name WHYPE
        uint16 bps; // share of every payment; all legs sum to 10000
        uint16 maxSlippageBps; // recipient-set; 0 = asset default; else MIN_SLIPPAGE_BPS..MAX_SLIPPAGE_BPS
        bool deliverNative; // WHYPE legs only: true = native HYPE, false = WHYPE
    }

    function MIN_SLIPPAGE_BPS() external pure returns (uint16); // 10
    function MAX_SLIPPAGE_BPS() external pure returns (uint16); // 300
    function MAX_LEGS() external pure returns (uint8); // 8

    function setMix(Leg[] calldata legs) external;
    function setMixBySig(address wallet, Leg[] calldata legs, uint256 nonce, uint256 deadline, bytes calldata sig)
        external;
    function clearMix() external;

    function mixOf(address wallet) external view returns (Leg[] memory legs, bool isDefault);
    function effectiveMix(address wallet) external view returns (Leg[] memory legs, uint256 delistedMask);
    function nonces(address wallet) external view returns (uint256);

    event MixSet(address indexed wallet, bytes32 mixHash, Leg[] legs);
    event MixCleared(address indexed wallet);

    error BadLegCount(uint256 n);
    error BadSum(uint256 sum);
    error DuplicateAsset(address asset);
    error AssetNotActive(address asset);
    error BadSlippage(uint16 bps);
    error NativeFlagOnNonWhype(address asset);
    error ZeroBps();
    error BadNonce();
    error Expired();
    error BadSignature();
}
