// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {TickMath} from "./TickMath.sol";

/// @title TwapLib
/// @notice Mean-tick and quote helpers for PriceGuard. The quote logic follows Uniswap v3-periphery's
/// OracleLibrary.getQuoteAtTick (rewritten on OpenZeppelin Math.mulDiv), generalised to take a sqrt price directly so
/// spot and time-weighted prices go through one code path.
library TwapLib {
    /// @notice Mean tick over `window` from two cumulative tick readings, rounded toward negative infinity.
    function meanTick(int56 cumulativeOld, int56 cumulativeNew, uint32 window) internal pure returns (int24) {
        int56 delta = cumulativeNew - cumulativeOld;
        int56 w = int56(uint56(window));
        int56 t = delta / w;
        if (delta < 0 && (delta % w != 0)) t--;
        return int24(t);
    }

    /// @notice Amount of quote token (base units) for `baseAmount` base units of base token at `sqrtPriceX96`.
    /// @param baseIsToken0 true when the base token is token0 of the pool (price = token1 per token0).
    function quoteAtSqrtPrice(uint160 sqrtPriceX96, uint128 baseAmount, bool baseIsToken0)
        internal
        pure
        returns (uint256 quoteAmount)
    {
        if (sqrtPriceX96 <= type(uint128).max) {
            uint256 ratioX192 = uint256(sqrtPriceX96) * sqrtPriceX96;
            quoteAmount = baseIsToken0
                ? Math.mulDiv(ratioX192, baseAmount, 1 << 192)
                : Math.mulDiv(1 << 192, baseAmount, ratioX192);
        } else {
            uint256 ratioX128 = Math.mulDiv(sqrtPriceX96, sqrtPriceX96, 1 << 64);
            quoteAmount = baseIsToken0
                ? Math.mulDiv(ratioX128, baseAmount, 1 << 128)
                : Math.mulDiv(1 << 128, baseAmount, ratioX128);
        }
    }

    function quoteAtTick(int24 tick, uint128 baseAmount, bool baseIsToken0) internal pure returns (uint256) {
        return quoteAtSqrtPrice(TickMath.getSqrtRatioAtTick(tick), baseAmount, baseIsToken0);
    }

    /// @notice Price of one whole base token in whole quote tokens, times 1e18.
    /// @dev Computed as quote(10^baseDecimals * 1e18) / 10^quoteDecimals to keep 18 digits of precision.
    function priceX18FromSqrt(uint160 sqrtPriceX96, bool baseIsToken0, uint8 baseDecimals, uint8 quoteDecimals)
        internal
        pure
        returns (uint256)
    {
        uint128 base = uint128(10 ** uint256(baseDecimals) * 1e18);
        return quoteAtSqrtPrice(sqrtPriceX96, base, baseIsToken0) / (10 ** uint256(quoteDecimals));
    }

    function priceX18FromTick(int24 tick, bool baseIsToken0, uint8 baseDecimals, uint8 quoteDecimals)
        internal
        pure
        returns (uint256)
    {
        return priceX18FromSqrt(TickMath.getSqrtRatioAtTick(tick), baseIsToken0, baseDecimals, quoteDecimals);
    }

    /// @notice True when `a` is within `bandBps` of `ref`: |a - ref| * 10000 <= ref * bandBps.
    function withinBand(uint256 a, uint256 ref, uint16 bandBps) internal pure returns (bool) {
        uint256 diff = a > ref ? a - ref : ref - a;
        return Math.mulDiv(diff, 10_000, 1) <= Math.mulDiv(ref, bandBps, 1);
    }

    /// @notice USDC value (6 decimals) of `amount` base units at a USD price X18, rounded down:
    /// amount * refPriceX18 / 10^decimals / 1e12.
    function valueUsdc(uint256 amount, uint256 refPriceX18, uint8 decimals) internal pure returns (uint256) {
        return Math.mulDiv(amount, refPriceX18, 10 ** uint256(decimals) * 1e12);
    }
}
