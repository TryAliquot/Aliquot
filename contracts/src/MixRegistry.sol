// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {IMixRegistry} from "./interfaces/IMixRegistry.sol";
import {IAssetAllowlist} from "./interfaces/IAssetAllowlist.sol";

/// @title MixRegistry
/// @notice One receive-mix per wallet. Only the wallet itself (directly or by EIP-712 / ERC-1271 signature) can write
/// its mix. There is no admin. A wallet that never set a mix receives 100% USDC.
contract MixRegistry is IMixRegistry, EIP712 {
    uint16 public constant MIN_SLIPPAGE_BPS = 10;
    uint16 public constant MAX_SLIPPAGE_BPS = 300;
    uint8 public constant MAX_LEGS = 8;
    uint16 internal constant TOTAL_BPS = 10_000;

    bytes32 public constant LEG_TYPEHASH =
        keccak256("Leg(address asset,uint16 bps,uint16 maxSlippageBps,bool deliverNative)");
    bytes32 public constant SETMIX_TYPEHASH = keccak256(
        "SetMix(address wallet,Leg[] legs,uint256 nonce,uint256 deadline)Leg(address asset,uint16 bps,uint16 maxSlippageBps,bool deliverNative)"
    );

    IAssetAllowlist public immutable ALLOWLIST;
    address public immutable USDC;
    address public immutable WHYPE;

    mapping(address wallet => Leg[]) internal _mixes;
    mapping(address wallet => uint256) public nonces;

    constructor(address allowlist) EIP712("Aliquot MixRegistry", "1") {
        ALLOWLIST = IAssetAllowlist(allowlist);
        USDC = IAssetAllowlist(allowlist).USDC();
        WHYPE = IAssetAllowlist(allowlist).WHYPE();
    }

    // ------------------------------------------------------------------ writes

    function setMix(Leg[] calldata legs) external {
        _set(msg.sender, legs);
    }

    function setMixBySig(address wallet, Leg[] calldata legs, uint256 nonce, uint256 deadline, bytes calldata sig)
        external
    {
        if (block.timestamp > deadline) revert Expired();
        if (nonce != nonces[wallet]) revert BadNonce();
        bytes32 digest =
            _hashTypedDataV4(keccak256(abi.encode(SETMIX_TYPEHASH, wallet, _hashLegs(legs), nonce, deadline)));
        if (!SignatureChecker.isValidSignatureNow(wallet, digest, sig)) revert BadSignature();
        unchecked {
            nonces[wallet] = nonce + 1;
        }
        _set(wallet, legs);
    }

    function clearMix() external {
        delete _mixes[msg.sender];
        emit MixCleared(msg.sender);
    }

    // ------------------------------------------------------------------ views

    function mixOf(address wallet) public view returns (Leg[] memory legs, bool isDefault) {
        Leg[] storage stored = _mixes[wallet];
        uint256 n = stored.length;
        if (n == 0) {
            legs = new Leg[](1);
            legs[0] = Leg({asset: USDC, bps: TOTAL_BPS, maxSlippageBps: 0, deliverNative: false});
            return (legs, true);
        }
        legs = new Leg[](n);
        for (uint256 i; i < n; ++i) {
            legs[i] = stored[i];
        }
        return (legs, false);
    }

    /// @notice What settlement uses. A leg whose asset is no longer Active is rewritten to USDC (bit k of
    /// delistedMask set), and a maxSlippageBps of 0 is replaced by the asset's default.
    function effectiveMix(address wallet) external view returns (Leg[] memory legs, uint256 delistedMask) {
        (legs,) = mixOf(wallet);
        for (uint256 k; k < legs.length; ++k) {
            Leg memory leg = legs[k];
            if (!ALLOWLIST.isActive(leg.asset)) {
                leg.asset = USDC;
                leg.deliverNative = false;
                leg.maxSlippageBps = 0;
                delistedMask |= (uint256(1) << k);
            }
            if (leg.maxSlippageBps == 0) {
                leg.maxSlippageBps = ALLOWLIST.info(leg.asset).defaultMaxSlippageBps;
            }
        }
    }

    /// @notice The EIP-712 domain separator, exposed for off-chain signers.
    function DOMAIN_SEPARATOR() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    // ------------------------------------------------------------------ internal

    function _set(address wallet, Leg[] calldata legs) internal {
        uint256 n = legs.length;
        if (n == 0 || n > MAX_LEGS) revert BadLegCount(n);
        uint256 sum = 0;
        for (uint256 i; i < n; ++i) {
            Leg calldata leg = legs[i];
            if (leg.bps == 0) revert ZeroBps();
            for (uint256 j; j < i; ++j) {
                if (legs[j].asset == leg.asset) revert DuplicateAsset(leg.asset);
            }
            if (!ALLOWLIST.isActive(leg.asset)) revert AssetNotActive(leg.asset);
            if (
                leg.maxSlippageBps != 0
                    && (leg.maxSlippageBps < MIN_SLIPPAGE_BPS || leg.maxSlippageBps > MAX_SLIPPAGE_BPS)
            ) {
                revert BadSlippage(leg.maxSlippageBps);
            }
            if (leg.deliverNative && leg.asset != WHYPE) revert NativeFlagOnNonWhype(leg.asset);
            sum += leg.bps;
        }
        if (sum != TOTAL_BPS) revert BadSum(sum);

        delete _mixes[wallet];
        Leg[] storage stored = _mixes[wallet];
        for (uint256 i; i < n; ++i) {
            stored.push(legs[i]);
        }
        emit MixSet(wallet, keccak256(abi.encode(legs)), legs);
    }

    function _hashLegs(Leg[] calldata legs) internal pure returns (bytes32) {
        bytes32[] memory hashes = new bytes32[](legs.length);
        for (uint256 i; i < legs.length; ++i) {
            hashes[i] = keccak256(
                abi.encode(LEG_TYPEHASH, legs[i].asset, legs[i].bps, legs[i].maxSlippageBps, legs[i].deliverNative)
            );
        }
        return keccak256(abi.encodePacked(hashes));
    }
}
