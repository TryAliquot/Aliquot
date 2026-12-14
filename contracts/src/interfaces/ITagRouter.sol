// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title ITagRouter
/// @notice Resolve, read mixes, convert, deliver, sweep. No owner. Holds nothing after a call.
interface ITagRouter {
    struct SwapStep {
        address target; // must be an allowlisted venue
        bytes data; // selector must be allowlisted for target
        address assetOut; // the distinct output asset this step produces (WHYPE for HYPE legs)
        uint256 amountIn; // of the working asset, net of fees
        uint256 minOut; // payer-signed minimum for this output asset
        uint32 gasBudget; // must be <= LEG_GAS_BUDGET
    }

    struct PayParams {
        bytes32 registryId; // zero with node == 0 for a payment to a wallet address
        bytes32 node;
        address expectedDestination; // what the pay page showed; revert on mismatch
        bytes32 expectedSplitsHash; // zero when the tag has no splits
        bytes32 linkId; // zero when not paying a link
        address tokenIn; // NATIVE for HYPE
        uint256 amountIn;
        SwapStep normalize; // used only when tokenIn is not allowlisted: tokenIn -> USDC. target zero = unused
        SwapStep[] steps; // one per distinct output asset, in any order
        SwapStep[] fallbackSteps; // working asset -> USDC; assetOut names the step asset it backs
        bytes32 memoHash;
        uint64 deadline;
    }

    function LEG_GAS_BUDGET() external view returns (uint32);
    function VERSION() external pure returns (string memory);

    function pay(PayParams calldata p) external payable returns (bytes32 receiptId);
    function payWithPermit2(
        PayParams calldata p,
        address payer,
        uint256 permitNonce,
        uint256 permitDeadline,
        bytes calldata signature
    ) external returns (bytes32 receiptId);
    function _runStep(bytes calldata encodedStepContext) external returns (uint256 delta);

    // rung: 0 = same-asset fast path, 1 = mix leg as set, 2 = USDC safe-settle, 3 = paying-token pass-through
    event Receipt(
        bytes32 indexed receiptId,
        address indexed payer,
        bytes32 indexed tagHash,
        address tokenIn,
        uint256 amountIn,
        uint256 valueUsdc,
        bytes32 memoHash,
        bytes32 linkId
    );
    event LegSettled(
        bytes32 indexed receiptId,
        address indexed recipient,
        address asset,
        uint256 amount,
        uint8 rung,
        uint256 feePaid,
        uint256 refPriceX18
    );
    event Notice(
        bytes32 indexed receiptId,
        address indexed recipient,
        address intendedAsset,
        address deliveredAsset,
        uint8 reason
    );

    error DeadlinePassed();
    error ZeroAmount();
    error BadMsgValue();
    error DestinationMismatch(address resolved);
    error SplitsMismatch(bytes32 resolvedHash);
    error FeatureOff();
    error LinkNotPayable(bytes32 linkId);
    error LinkTermsMismatch();
    error LinkUnderpaid(uint256 valueUsdc, uint256 amountUsdc);
    error NormalizeRequired();
    error NormalizeFailed();
    error VenueNotAllowed(address target, bytes4 selector);
    error GasBudgetTooHigh(uint32 gasBudget);
    error MissingStep(address assetOut);
    error DuplicateStep(address assetOut);
    error StepAmountMismatch(address assetOut, uint256 expected, uint256 given);
    error NothingSettles();
    error TransferFailed(address asset, address to);
    error ResidueLeft(address asset, uint256 balance);
    error OnlySelf();
}
