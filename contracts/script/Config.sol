// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPriceGuard} from "../src/interfaces/IPriceGuard.sol";

/// @notice Elysium (chain 99901) addresses and v1 parameters.
/// VERIFIED = read over the public RPC by the backend brief's verification rows (see contracts/README.md).
/// PROPOSED = a parameter chosen for launch; it is not a fact about the chain and must be re-read before deploy.
library ElysiumAddresses {
    uint256 internal constant CHAIN_ID = 99_901;

    // VERIFIED: tokens (Kinetiq contract-addresses page; RPC read)
    address internal constant USDC = 0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65;
    address internal constant WHYPE = 0xbA876237B0F021A6c6D852d6c26E107997cC5E81;
    address internal constant KHYPE = 0x248888D396A546A69A188f3Deb476964e581E9d0;
    address internal constant KNTQ = 0xe45a355d9e9cAd2aD85F2d03E3eE3102A036acF0;
    address internal constant LOOKALIKE_WHYPE = 0x0269031ace34a7821e9D9980d087c35cE7c19EEF; // reject

    // VERIFIED: public infrastructure
    address internal constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    address internal constant V4_STATE_VIEW = 0x27eD73aE0652fdCf71d6793412A7525f32bE9dfE;
    address internal constant UNIVERSAL_ROUTER = 0x1B341FDD55d56F8E08409A2C25DDFad93Eb03C1a;
    address internal constant KYBER_ROUTER = 0x6131B5fae19EA4f9D964eAc0408E4408b66337b5;

    // VERIFIED: tag registries (read-only)
    address internal constant ELY_NAMES = 0x41C58f003f898c30Af24be6A2EF74aB975637e3C;
    address internal constant HL_SHADOW = 0xAEb09D740Ea452E6476E073c250a51E3A90dC238;

    // VERIFIED: pools
    address internal constant AERO_USDC_WHYPE = 0x97796D80b6A1db78632f7451196b04f307329EB6; // token0 USDC
    address internal constant RAMSES_USDC_WHYPE = 0xD329b88BA62483918c3F6c9421178345cF9EEBc2; // token0 USDC
    address internal constant AERO_KHYPE_WHYPE = 0x180Aa783D1cFFc984CECb27B710686146A8905Db; // token0 kHYPE
    bytes32 internal constant V4_KHYPE_WHYPE = 0x890fc38d3b7ce4482eaab02250be48f596aec0b60c10f29fa2d1ccf356c3740c;
    address internal constant AERO_KNTQ_WHYPE = 0x5ecB73050f35D8bD67231512C3bef91ad0b3dcc7; // token0 WHYPE
    address internal constant RAMSES_KNTQ_WHYPE = 0xde07161F99A7C01C56F602e73F31918cbDAc9BbC; // token0 WHYPE

    // PROPOSED parameters
    uint64 internal constant ADD_DELAY = 2 days; // 48 h: the floor the audit rubric asks for
    uint32 internal constant TWAP_WINDOW = 120; // the Ramses KNTQ pool has history for 300 s, not 1,800 s
    uint16 internal constant AGREE_BAND_BPS = 100;
    uint32 internal constant LEG_GAS_BUDGET = 1_500_000;
    uint256 internal constant KHYPE_RATIO_LO = 0.95e18;
    uint256 internal constant KHYPE_RATIO_HI = 1.15e18;
    uint256 internal constant RATIO_HI_HARD_CAP = 1.25e18;
    uint128 internal constant MIN_TWAP_LIQUIDITY = 1; // PROPOSED placeholder: set from a fresh liquidity read

    function routes() internal pure returns (bytes32[] memory ids, IPriceGuard.Route[] memory rs) {
        ids = new bytes32[](3);
        rs = new IPriceGuard.Route[](3);
        ids[0] = "HYPE";
        rs[0] = IPriceGuard.Route({
            twapPool: AERO_USDC_WHYPE,
            twapKind: IPriceGuard.PoolKind.ClSlot0Six,
            assetIsToken0: false,
            quoteAsset: USDC,
            agreePool: RAMSES_USDC_WHYPE,
            agreeKind: IPriceGuard.PoolKind.ClSlot0Seven,
            agreeV4Id: bytes32(0),
            agreeAssetIsToken0: false,
            minTwapLiquidity: MIN_TWAP_LIQUIDITY,
            ratioLoX18: 0,
            ratioHiX18: 0
        });
        ids[1] = "KNTQ";
        rs[1] = IPriceGuard.Route({
            twapPool: AERO_KNTQ_WHYPE,
            twapKind: IPriceGuard.PoolKind.ClSlot0Six,
            assetIsToken0: false,
            quoteAsset: WHYPE,
            agreePool: RAMSES_KNTQ_WHYPE,
            agreeKind: IPriceGuard.PoolKind.ClSlot0Seven,
            agreeV4Id: bytes32(0),
            agreeAssetIsToken0: false,
            minTwapLiquidity: MIN_TWAP_LIQUIDITY,
            ratioLoX18: 0,
            ratioHiX18: 0
        });
        ids[2] = "KHYPE";
        rs[2] = IPriceGuard.Route({
            twapPool: AERO_KHYPE_WHYPE,
            twapKind: IPriceGuard.PoolKind.ClSlot0Six,
            assetIsToken0: true,
            quoteAsset: WHYPE,
            agreePool: address(0),
            agreeKind: IPriceGuard.PoolKind.UniV4,
            agreeV4Id: V4_KHYPE_WHYPE,
            agreeAssetIsToken0: true, // kHYPE 0x2488... sorts below WHYPE 0xbA87...
            minTwapLiquidity: MIN_TWAP_LIQUIDITY,
            ratioLoX18: KHYPE_RATIO_LO,
            ratioHiX18: KHYPE_RATIO_HI
        });
    }
}
