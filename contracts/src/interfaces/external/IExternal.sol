// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Wrapped HYPE on Elysium (Arbitrum aeWETH implementation).
interface IWHYPE {
    function deposit() external payable;
    function withdraw(uint256 amount) external;
    function balanceOf(address) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
}

/// @notice The native `.ely` name registry (ElyNamesMainnet). Read-only use.
interface INativeNameRegistry {
    function ownerOf(uint256 id) external view returns (address);
    function expiries(uint256 id) external view returns (uint64);
}

/// @notice The `.hl` shadow registry (NameShadowRegistry). Read-only use.
interface IShadowRegistry {
    struct Shadow {
        address canonicalOwner;
        uint64 lastSyncSeq;
        bool exists;
        uint64 expiry;
        uint64 sourceBlock;
        uint64 sourceTimestamp;
    }

    function getShadow(uint256 tokenId) external view returns (Shadow memory);
}

/// @notice Concentrated-liquidity pool reads used by PriceGuard (Aero CL, Ramses v3, Uniswap v3 style).
interface IObservablePool {
    function observe(uint32[] calldata secondsAgos)
        external
        view
        returns (int56[] memory tickCumulatives, uint160[] memory secondsPerLiquidityCumulativeX128s);
    function liquidity() external view returns (uint128);
}

/// @notice Uniswap v4 StateView.
interface IStateView {
    function getSlot0(bytes32 poolId)
        external
        view
        returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee);
}

/// @notice Subset of Uniswap Permit2 (ISignatureTransfer) used by TagRouter.payWithPermit2.
interface ISignatureTransfer {
    struct TokenPermissions {
        address token;
        uint256 amount;
    }

    struct PermitTransferFrom {
        TokenPermissions permitted;
        uint256 nonce;
        uint256 deadline;
    }

    struct SignatureTransferDetails {
        address to;
        uint256 requestedAmount;
    }

    function permitWitnessTransferFrom(
        PermitTransferFrom calldata permit,
        SignatureTransferDetails calldata transferDetails,
        address owner,
        bytes32 witness,
        string calldata witnessTypeString,
        bytes calldata signature
    ) external;
}
