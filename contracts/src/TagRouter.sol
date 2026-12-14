// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {ITagRouter} from "./interfaces/ITagRouter.sol";
import {IAssetAllowlist} from "./interfaces/IAssetAllowlist.sol";
import {IMixRegistry} from "./interfaces/IMixRegistry.sol";
import {ITagBinding} from "./interfaces/ITagBinding.sol";
import {IPriceGuard} from "./interfaces/IPriceGuard.sol";
import {IFeeVault} from "./interfaces/IFeeVault.sol";
import {IWHYPE, ISignatureTransfer} from "./interfaces/external/IExternal.sol";
import {TwapLib} from "./lib/TwapLib.sol";

/// @title TagRouter v1.0 (single recipient)
/// @notice Pays a tag or a wallet in any token and delivers the recipient's receive-mix in the same transaction.
/// Resolve, pull, plan, fast path, convert (one swap per distinct output asset), safe-settle ladder, deliver, sweep,
/// assert zero. No owner, no setter, no pause. Holds nothing after a call.
/// @dev Splits and pay links arrive with router v1.1; this deployment rejects them with FeatureOff.
/// Every check that protects the recipient is enforced here, so a compromised quote service cannot mis-route funds.
contract TagRouter is ITagRouter, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    address public constant NATIVE = 0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE;
    bytes4 public constant UNIVERSAL_ROUTER_EXECUTE = 0x3593564c;
    uint256 public constant NATIVE_SEND_GAS = 30_000;
    uint32 public constant MIN_LEG_GAS_BUDGET = 50_000;
    uint32 public constant MAX_LEG_GAS_BUDGET = 10_000_000;
    /// @dev Gas kept back beyond a step's venue budget for the step's own bookkeeping and guard reads.
    uint256 public constant STEP_OVERHEAD_GAS = 400_000;

    bytes32 public constant PAY_WITNESS_TYPEHASH = keccak256("PayWitness(bytes32 paramsHash)");
    string public constant PAY_WITNESS_TYPE_STRING =
        "PayWitness witness)PayWitness(bytes32 paramsHash)TokenPermissions(address token,uint256 amount)";

    uint8 internal constant RUNG_FAST = 0;
    uint8 internal constant RUNG_MIX = 1;
    uint8 internal constant RUNG_USDC = 2;
    uint8 internal constant RUNG_PASS = 3;

    uint8 internal constant N_SLIPPAGE = 1;
    uint8 internal constant N_GUARD = 2;
    uint8 internal constant N_DELISTED = 3;
    uint8 internal constant N_VENUE = 4;
    uint8 internal constant N_CONVERSIONS_OFF = 5;
    uint8 internal constant N_LEG_CAP = 6;
    uint8 internal constant N_NATIVE_FAILED = 7;

    IAssetAllowlist public immutable ALLOWLIST;
    IPriceGuard public immutable PRICE_GUARD;
    IMixRegistry public immutable MIX_REGISTRY;
    ITagBinding public immutable TAG_BINDING;
    IFeeVault public immutable FEE_VAULT;
    ISignatureTransfer public immutable PERMIT2;
    address public immutable USDC;
    address public immutable WHYPE;
    uint32 public immutable LEG_GAS_BUDGET;

    uint256 public receiptNonce;

    // ---- step-runner failure signals, mapped to Notice reasons by the caller
    error StepSlippage();
    error StepGuard();
    error StepVenue();
    /// @dev The transaction did not carry enough gas to give a venue its full budget. Reverts the whole payment so a
    /// payer cannot force a recipient down the ladder by under-funding gas.
    error NotEnoughGas();
    error ZeroAddress();
    error BadGasBudget(uint32 legGasBudget);
    error NativeOnlyFromWhype();

    struct StepCtx {
        SwapStep step;
        address assetIn;
        uint256 fee;
        uint16 maxSlippageBps;
        bool guarded;
    }

    /// @dev Everything about one payment, kept in memory to stay clear of the stack limit.
    struct Ctx {
        bytes32 receiptId;
        address payer;
        address recipient;
        bytes32 tagHash;
        address working; // ERC-20 being converted: WHYPE for native HYPE, USDC after normalisation
        uint256 received; // tokenIn measured by balance delta
        uint256 workingAmount;
        uint256 workingPx; // PriceGuard reference of the working asset; 0 when not ok
        uint8 workingDecimals;
        bool workingGuardOk;
        bool conversionsOff;
        uint16 feeBps;
        uint256 valueUsdc;
        uint256 surplusUsdc;
    }

    struct Plan {
        IMixRegistry.Leg[] legs;
        address[] intended; // the asset the recipient asked for (differs from legs[k].asset when de-listed)
        uint256[] legIn; // gross input of the working asset per leg
        bool[] done;
    }

    constructor(
        address allowlist,
        address priceGuard,
        address mixRegistry,
        address tagBinding,
        address feeVault,
        address permit2,
        address splitRegistry,
        address payLinks,
        uint32 legGasBudget
    ) {
        if (
            allowlist == address(0) || priceGuard == address(0) || mixRegistry == address(0) || tagBinding == address(0)
                || feeVault == address(0) || permit2 == address(0)
        ) revert ZeroAddress();
        // v1.0 ships without splits and links; v1.1 is a new deployment that wires them.
        if (splitRegistry != address(0) || payLinks != address(0)) revert FeatureOff();
        if (legGasBudget < MIN_LEG_GAS_BUDGET || legGasBudget > MAX_LEG_GAS_BUDGET) revert BadGasBudget(legGasBudget);
        ALLOWLIST = IAssetAllowlist(allowlist);
        PRICE_GUARD = IPriceGuard(priceGuard);
        MIX_REGISTRY = IMixRegistry(mixRegistry);
        TAG_BINDING = ITagBinding(tagBinding);
        FEE_VAULT = IFeeVault(feeVault);
        PERMIT2 = ISignatureTransfer(permit2);
        USDC = IAssetAllowlist(allowlist).USDC();
        WHYPE = IAssetAllowlist(allowlist).WHYPE();
        LEG_GAS_BUDGET = legGasBudget;
    }

    /// @dev Native HYPE is accepted only from WHYPE (unwrapping). Anything force-sent is swept like any donation.
    receive() external payable {
        if (msg.sender != WHYPE) revert NativeOnlyFromWhype();
    }

    function VERSION() external pure returns (string memory) {
        return "1.0";
    }

    // ================================================================== entry points

    function pay(PayParams calldata p) external payable nonReentrant returns (bytes32 receiptId) {
        Ctx memory c = _begin(p, msg.sender);
        if (p.tokenIn == NATIVE) {
            if (msg.value != p.amountIn) revert BadMsgValue();
            IWHYPE(WHYPE).deposit{value: msg.value}();
            c.received = msg.value;
        } else {
            if (msg.value != 0) revert BadMsgValue();
            uint256 before = IERC20(p.tokenIn).balanceOf(address(this));
            IERC20(p.tokenIn).safeTransferFrom(msg.sender, address(this), p.amountIn);
            c.received = IERC20(p.tokenIn).balanceOf(address(this)) - before;
        }
        return _settle(p, c);
    }

    /// @notice Gasless: anyone may submit. The Permit2 witness is the hash of PayParams, so the submitter cannot
    /// change any field the payer signed.
    function payWithPermit2(
        PayParams calldata p,
        address payer,
        uint256 permitNonce,
        uint256 permitDeadline,
        bytes calldata signature
    ) external nonReentrant returns (bytes32 receiptId) {
        if (p.tokenIn == NATIVE) revert BadMsgValue();
        Ctx memory c = _begin(p, payer);
        bytes32 witness = keccak256(abi.encode(PAY_WITNESS_TYPEHASH, keccak256(abi.encode(p))));
        uint256 before = IERC20(p.tokenIn).balanceOf(address(this));
        PERMIT2.permitWitnessTransferFrom(
            ISignatureTransfer.PermitTransferFrom({
                permitted: ISignatureTransfer.TokenPermissions({token: p.tokenIn, amount: p.amountIn}),
                nonce: permitNonce,
                deadline: permitDeadline
            }),
            ISignatureTransfer.SignatureTransferDetails({to: address(this), requestedAmount: p.amountIn}),
            payer,
            witness,
            PAY_WITNESS_TYPE_STRING,
            signature
        );
        c.received = IERC20(p.tokenIn).balanceOf(address(this)) - before;
        return _settle(p, c);
    }

    /// @notice Internal step runner. Only this contract can call it; it runs inside try/catch so a failed step rolls
    /// back cleanly, fee included.
    function _runStep(bytes calldata encodedStepContext) external returns (uint256 delta) {
        if (msg.sender != address(this)) revert OnlySelf();
        StepCtx memory s = abi.decode(encodedStepContext, (StepCtx));
        if (s.fee != 0) IERC20(s.assetIn).safeTransfer(address(FEE_VAULT), s.fee);
        delta = _callVenue(s.step, s.assetIn);
        if (delta < s.step.minOut) revert StepSlippage();
        if (s.guarded) _checkBound(s, delta);
    }

    /// @dev Approve the exact input (or pre-fund the Universal Router), call with the step's gas budget, reset the
    /// approval and measure what arrived. The router trusts balance deltas, never calldata.
    function _callVenue(SwapStep memory st, address assetIn) internal returns (uint256 delta) {
        IERC20 tin = IERC20(assetIn);
        IERC20 tout = IERC20(st.assetOut);
        uint256 inBefore = tin.balanceOf(address(this));
        uint256 outBefore = tout.balanceOf(address(this));
        bool prefund = bytes4(st.data) == UNIVERSAL_ROUTER_EXECUTE;
        if (prefund) tin.safeTransfer(st.target, st.amountIn);
        else tin.forceApprove(st.target, st.amountIn);
        (bool ok,) = st.target.call{gas: st.gasBudget}(st.data);
        if (!prefund) tin.forceApprove(st.target, 0);
        if (!ok) revert StepVenue();
        uint256 inAfter = tin.balanceOf(address(this));
        uint256 outAfter = tout.balanceOf(address(this));
        // the venue may spend at most the exact input, and must not take any of the output asset
        if (inAfter + st.amountIn < inBefore || outAfter < outBefore) revert StepVenue();
        delta = outAfter - outBefore;
    }

    function _checkBound(StepCtx memory s, uint256 delta) internal view {
        (bool within, IPriceGuard.Reason reason) =
            PRICE_GUARD.withinBound(s.assetIn, s.step.amountIn, s.step.assetOut, delta, s.maxSlippageBps);
        if (!within) {
            // slither-disable-next-line incorrect-equality
            if (reason == IPriceGuard.Reason.Ok) revert StepSlippage();
            revert StepGuard();
        }
    }

    // ================================================================== settlement

    function _begin(PayParams calldata p, address payer) internal returns (Ctx memory c) {
        if (block.timestamp > p.deadline) revert DeadlinePassed();
        if (p.amountIn == 0) revert ZeroAmount();
        if (p.expectedSplitsHash != bytes32(0) || p.linkId != bytes32(0)) revert FeatureOff();
        c.payer = payer;
        if (p.registryId == bytes32(0) && p.node == bytes32(0)) {
            if (p.expectedDestination == address(0)) revert DestinationMismatch(address(0));
            c.recipient = p.expectedDestination;
        } else {
            // slither-disable-next-line unused-return
            (address dest,) = TAG_BINDING.resolveDestination(p.registryId, p.node);
            if (dest != p.expectedDestination) revert DestinationMismatch(dest);
            c.recipient = dest;
            c.tagHash = keccak256(abi.encode(p.registryId, p.node));
        }
        unchecked {
            c.receiptId = keccak256(abi.encode(block.chainid, address(this), ++receiptNonce));
        }
    }

    function _settle(PayParams calldata p, Ctx memory c) internal returns (bytes32) {
        c.conversionsOff = ALLOWLIST.conversionsOff();
        c.feeBps = FEE_VAULT.feeBpsFor(c.recipient);
        address tokenIn = p.tokenIn == NATIVE ? WHYPE : p.tokenIn;

        if (ALLOWLIST.isActive(tokenIn)) {
            c.working = tokenIn;
            c.workingAmount = c.received;
            // slither-disable-next-line unused-return
            (c.workingGuardOk, c.workingPx,) = PRICE_GUARD.check(tokenIn);
            c.workingDecimals = ALLOWLIST.info(tokenIn).decimals;
            if (tokenIn == USDC) c.valueUsdc = c.received;
            else if (c.workingGuardOk) c.valueUsdc = TwapLib.valueUsdc(c.received, c.workingPx, c.workingDecimals);
        } else {
            _normalize(p, c, tokenIn);
        }

        Plan memory plan = _plan(c);
        _fastPath(c, plan);
        _convertAll(p, c, plan);
        if (c.surplusUsdc != 0) {
            IERC20(USDC).safeTransfer(c.recipient, c.surplusUsdc);
            emit LegSettled(c.receiptId, c.recipient, USDC, c.surplusUsdc, RUNG_FAST, 0, 1e18);
        }
        _sweepAndAssert(p, c, plan);
        emit Receipt(c.receiptId, c.payer, c.tagHash, p.tokenIn, p.amountIn, c.valueUsdc, p.memoHash, p.linkId);
        return c.receiptId;
    }

    /// @dev tokenIn is not on the allowlist, so the guard cannot price it: sell all of it to USDC under the payer's
    /// own signed minimum or revert the payment. The working amount is exactly normalize.minOut; anything above it
    /// is delivered as USDC at rung 0 with no fee.
    function _normalize(PayParams calldata p, Ctx memory c, address tokenIn) internal {
        SwapStep calldata n = p.normalize;
        if (n.target == address(0)) revert NormalizeRequired();
        if (c.conversionsOff) revert NothingSettles();
        if (n.assetOut != USDC) revert NormalizeFailed();
        // Fee-on-transfer tokens arrive short, so the step may sell at most what arrived; any remainder is swept
        // to the recipient with the rest of the paying token.
        if (n.amountIn == 0 || n.amountIn > c.received) revert StepAmountMismatch(tokenIn, c.received, n.amountIn);
        _checkVenue(n);
        _ensureGas(n.gasBudget);
        StepCtx memory s = StepCtx({step: n, assetIn: tokenIn, fee: 0, maxSlippageBps: 0, guarded: false});
        uint256 out = 0;
        try this._runStep(abi.encode(s)) returns (uint256 d) {
            out = d;
        } catch {
            revert NormalizeFailed();
        }
        c.working = USDC;
        c.workingAmount = n.minOut;
        c.workingPx = 1e18;
        c.workingDecimals = ALLOWLIST.info(USDC).decimals;
        c.workingGuardOk = true;
        c.valueUsdc = n.minOut;
        c.surplusUsdc = out - n.minOut;
    }

    function _plan(Ctx memory c) internal view returns (Plan memory plan) {
        uint256 mask;
        (plan.legs, mask) = MIX_REGISTRY.effectiveMix(c.recipient);
        uint256 n = plan.legs.length;
        plan.intended = new address[](n);
        plan.legIn = new uint256[](n);
        plan.done = new bool[](n);
        IMixRegistry.Leg[] memory raw = new IMixRegistry.Leg[](0);
        // slither-disable-next-line unused-return
        if (mask != 0) (raw,) = MIX_REGISTRY.mixOf(c.recipient);
        uint256 allocated = 0;
        for (uint256 k; k < n; ++k) {
            // slither-disable-next-line incorrect-equality
            plan.intended[k] = (mask >> k) & 1 == 1 ? raw[k].asset : plan.legs[k].asset;
            // slither-disable-next-line incorrect-equality
            uint256 amt = k == n - 1 ? c.workingAmount - allocated : (c.workingAmount * plan.legs[k].bps) / 10_000;
            plan.legIn[k] = amt;
            allocated += amt;
        }
    }

    /// @dev Any leg whose asset equals the working asset moves directly. This branch has no fee code path at all.
    function _fastPath(Ctx memory c, Plan memory plan) internal {
        for (uint256 k; k < plan.legs.length; ++k) {
            if (plan.legs[k].asset != c.working || plan.intended[k] != plan.legs[k].asset) continue;
            plan.done[k] = true;
            _deliverLeg(
                c,
                plan,
                k,
                Delivery({asset: c.working, amount: plan.legIn[k], rung: RUNG_FAST, fee: 0, px: c.workingPx, notice: 0})
            );
        }
    }

    /// @dev One swap per distinct output asset. Legs that cannot settle as set go down the ladder together.
    function _convertAll(PayParams calldata p, Ctx memory c, Plan memory plan) internal {
        _checkStepSet(p.steps);
        _checkStepSet(p.fallbackSteps);
        for (uint256 k; k < plan.legs.length; ++k) {
            if (plan.done[k]) continue;
            address asset = plan.legs[k].asset;
            bool[] memory group = new bool[](plan.legs.length);
            for (uint256 j = k; j < plan.legs.length; ++j) {
                if (!plan.done[j] && plan.legs[j].asset == asset) group[j] = true;
            }
            _settleGroup(p, c, plan, asset, group);
        }
    }

    function _settleGroup(PayParams calldata p, Ctx memory c, Plan memory plan, address asset, bool[] memory group)
        internal
    {
        (uint8 pre, uint16 maxSlip, uint256 net, uint256 gross) = _precheck(c, plan, asset, group);
        // slither-disable-next-line incorrect-equality
        if (gross == 0) {
            // dust: every leg in this group rounded to zero input
            _deliverFallback(c, plan, group, asset, 0, 1, RUNG_MIX, 0);
            return;
        }
        if (pre != 0) {
            _ladder(p, c, plan, asset, group, gross, pre);
            return;
        }
        if (asset == c.working) {
            // only de-listed legs reach here (they were rewritten to USDC and the payment works in USDC)
            _deliverFallback(c, plan, group, asset, gross, gross, RUNG_USDC, N_DELISTED);
            return;
        }
        (bool found, uint256 idx) = _findStep(p.steps, asset);
        if (!found) revert MissingStep(asset);
        SwapStep calldata st = p.steps[idx];
        if (st.target == address(0)) {
            // declined by the quote service (for example an asset under its depth floor): safe-settle
            _ladder(p, c, plan, asset, group, gross, N_GUARD);
            return;
        }
        if (st.amountIn != net) revert StepAmountMismatch(asset, net, st.amountIn);
        _checkVenue(st);
        _ensureGas(st.gasBudget);
        uint256 fee = gross - net;
        StepCtx memory s = StepCtx({step: st, assetIn: c.working, fee: fee, maxSlippageBps: maxSlip, guarded: true});
        try this._runStep(abi.encode(s)) returns (uint256 delta) {
            _deliverGroup(c, plan, group, asset, delta, net);
        } catch (bytes memory err) {
            _ladder(p, c, plan, asset, group, gross, _reasonOf(err));
        }
    }

    /// @return pre 0 when the group may attempt rung 1, else the Notice reason that sends it down the ladder.
    function _precheck(Ctx memory c, Plan memory plan, address asset, bool[] memory group)
        internal
        view
        returns (uint8 pre, uint16 maxSlip, uint256 net, uint256 gross)
    {
        maxSlip = type(uint16).max;
        IAssetAllowlist.AssetInfo memory info = ALLOWLIST.info(asset);
        bool capExceeded = false;
        for (uint256 k; k < plan.legs.length; ++k) {
            if (!group[k]) continue;
            uint256 amt = plan.legIn[k];
            gross += amt;
            if (plan.intended[k] != asset) {
                net += amt; // a de-listed leg rides the USDC step at rung 2, without a fee
                continue;
            }
            net += amt - (amt * c.feeBps) / 10_000;
            if (plan.legs[k].maxSlippageBps < maxSlip) maxSlip = plan.legs[k].maxSlippageBps;
            if (c.workingGuardOk && TwapLib.valueUsdc(amt, c.workingPx, c.workingDecimals) > info.maxLegUsdc) {
                capExceeded = true;
            }
        }
        if (maxSlip == type(uint16).max) maxSlip = info.defaultMaxSlippageBps;
        if (c.conversionsOff) return (N_CONVERSIONS_OFF, maxSlip, net, gross);
        if (info.status != IAssetAllowlist.Status.Active) return (N_DELISTED, maxSlip, net, gross);
        if (!c.workingGuardOk) return (N_GUARD, maxSlip, net, gross);
        // slither-disable-next-line unused-return
        (bool okOut,,) = PRICE_GUARD.check(asset);
        if (!okOut) return (N_GUARD, maxSlip, net, gross);
        if (capExceeded) return (N_LEG_CAP, maxSlip, net, gross);
    }

    /// @dev Rung 2 (USDC), then rung 3 (the paying token), else the whole payment reverts with NothingSettles.
    function _ladder(
        PayParams calldata p,
        Ctx memory c,
        Plan memory plan,
        address asset,
        bool[] memory group,
        uint256 gross,
        uint8 reason
    ) internal {
        if (c.working == USDC && reason != N_CONVERSIONS_OFF) {
            _deliverFallback(c, plan, group, USDC, gross, gross, RUNG_USDC, reason);
            return;
        }
        if (!c.conversionsOff) {
            (bool found, uint256 idx) = _findStep(p.fallbackSteps, asset);
            if (found && p.fallbackSteps[idx].target != address(0)) {
                SwapStep calldata fb = p.fallbackSteps[idx];
                if (fb.amountIn != gross) revert StepAmountMismatch(asset, gross, fb.amountIn);
                _checkVenue(fb);
                _ensureGas(fb.gasBudget);
                SwapStep memory toUsdc = fb;
                toUsdc.assetOut = USDC;
                StepCtx memory s = StepCtx({
                    step: toUsdc,
                    assetIn: c.working,
                    fee: 0,
                    maxSlippageBps: ALLOWLIST.info(c.working).defaultMaxSlippageBps,
                    guarded: true
                });
                try this._runStep(abi.encode(s)) returns (uint256 delta) {
                    _deliverFallback(c, plan, group, USDC, delta, gross, RUNG_USDC, reason);
                    return;
                } catch {}
            }
        }
        // rung 3: the working asset is allowlisted here (a normalised payment works in USDC and settled above)
        if (!ALLOWLIST.isActive(c.working)) revert NothingSettles();
        _deliverFallback(c, plan, group, c.working, gross, gross, RUNG_PASS, reason);
    }

    // ================================================================== delivery

    /// @dev One delivered leg.
    struct Delivery {
        address asset;
        uint256 amount;
        uint8 rung;
        uint256 fee;
        uint256 px;
        uint8 notice;
    }

    /// @dev Rung 1: divide a swap's output between the legs it served, in proportion to their net input.
    function _deliverGroup(Ctx memory c, Plan memory plan, bool[] memory group, address asset, uint256 out, uint256 net)
        internal
    {
        uint256 last = _lastIndex(group);
        uint256 given = 0;
        Delivery memory d = Delivery({asset: asset, amount: 0, rung: RUNG_MIX, fee: 0, px: 0, notice: 0});
        // slither-disable-next-line unused-return
        (bool pxOk, uint256 px,) = PRICE_GUARD.check(asset);
        d.px = pxOk ? px : 0;
        for (uint256 k; k < plan.legs.length; ++k) {
            if (!group[k]) continue;
            bool delisted = plan.intended[k] != asset;
            d.fee = delisted ? 0 : (plan.legIn[k] * c.feeBps) / 10_000;
            d.amount = k == last ? out - given : (out * (plan.legIn[k] - d.fee)) / net;
            given += d.amount;
            d.rung = delisted ? RUNG_USDC : RUNG_MIX;
            d.notice = delisted ? N_DELISTED : 0;
            plan.done[k] = true;
            _deliverLeg(c, plan, k, d);
        }
    }

    /// @dev Rungs 2 and 3: divide what is delivered in proportion to each leg's gross input. No fee.
    function _deliverFallback(
        Ctx memory c,
        Plan memory plan,
        bool[] memory group,
        address delivered,
        uint256 out,
        uint256 gross,
        uint8 rung,
        uint8 reason
    ) internal {
        uint256 last = _lastIndex(group);
        uint256 given = 0;
        Delivery memory d = Delivery({asset: delivered, amount: 0, rung: rung, fee: 0, px: 0, notice: 0});
        d.px = delivered == USDC ? 1e18 : c.workingPx;
        for (uint256 k; k < plan.legs.length; ++k) {
            if (!group[k]) continue;
            d.amount = k == last ? out - given : (out * plan.legIn[k]) / gross;
            given += d.amount;
            d.notice = plan.intended[k] != plan.legs[k].asset ? N_DELISTED : reason;
            plan.done[k] = true;
            _deliverLeg(c, plan, k, d);
        }
    }

    function _deliverLeg(Ctx memory c, Plan memory plan, uint256 k, Delivery memory d) internal {
        address to = c.recipient;
        if (d.notice != 0) emit Notice(c.receiptId, to, plan.intended[k], d.asset, d.notice);
        if (d.amount != 0 && d.asset == WHYPE && plan.legs[k].deliverNative && plan.intended[k] == WHYPE) {
            IWHYPE(WHYPE).withdraw(d.amount);
            (bool sent,) = to.call{value: d.amount, gas: NATIVE_SEND_GAS}("");
            if (sent) {
                emit LegSettled(c.receiptId, to, NATIVE, d.amount, d.rung, d.fee, d.px);
                return;
            }
            IWHYPE(WHYPE).deposit{value: d.amount}();
            emit Notice(c.receiptId, to, NATIVE, WHYPE, N_NATIVE_FAILED);
        }
        if (d.amount != 0) IERC20(d.asset).safeTransfer(to, d.amount);
        emit LegSettled(c.receiptId, to, d.asset, d.amount, d.rung, d.fee, d.px);
    }

    /// @dev Sweep every touched asset's balance (dust, rounding, anything force-sent) to the recipient, then assert
    /// the router holds none of them. Sweeping first means nobody can block payments by donating to the router.
    function _sweepAndAssert(PayParams calldata p, Ctx memory c, Plan memory plan) internal {
        // Wraps force-sent HYPE into the immutable WHYPE contract (not an arbitrary recipient) so it is swept below.
        // slither-disable-next-line arbitrary-send-eth
        if (address(this).balance != 0) IWHYPE(WHYPE).deposit{value: address(this).balance}();
        _sweep(USDC, c.recipient);
        _sweep(WHYPE, c.recipient);
        if (p.tokenIn != NATIVE) _sweep(p.tokenIn, c.recipient);
        for (uint256 k; k < plan.legs.length; ++k) {
            _sweep(plan.legs[k].asset, c.recipient);
        }
    }

    function _sweep(address asset, address to) internal {
        uint256 bal = IERC20(asset).balanceOf(address(this));
        // slither-disable-next-line incorrect-equality
        if (bal == 0) return;
        IERC20(asset).safeTransfer(to, bal);
        bal = IERC20(asset).balanceOf(address(this));
        if (bal != 0) revert ResidueLeft(asset, bal);
    }

    // ================================================================== helpers

    function _checkVenue(SwapStep calldata st) internal view {
        bytes4 sel = st.data.length >= 4 ? bytes4(st.data[:4]) : bytes4(0);
        if (!ALLOWLIST.isVenue(st.target, sel)) revert VenueNotAllowed(st.target, sel);
        if (st.gasBudget > LEG_GAS_BUDGET) revert GasBudgetTooHigh(st.gasBudget);
    }

    function _ensureGas(uint32 gasBudget) internal view {
        // EIP-150 forwards at most 63/64 of the remaining gas; require room for the full venue budget plus overhead.
        if (gasleft() < (uint256(gasBudget) * 64) / 63 + STEP_OVERHEAD_GAS) revert NotEnoughGas();
    }

    function _checkStepSet(SwapStep[] calldata steps) internal pure {
        for (uint256 i; i < steps.length; ++i) {
            for (uint256 j; j < i; ++j) {
                if (steps[i].assetOut == steps[j].assetOut) revert DuplicateStep(steps[i].assetOut);
            }
        }
    }

    function _findStep(SwapStep[] calldata steps, address assetOut) internal pure returns (bool, uint256) {
        for (uint256 i; i < steps.length; ++i) {
            if (steps[i].assetOut == assetOut) return (true, i);
        }
        return (false, 0);
    }

    function _reasonOf(bytes memory err) internal pure returns (uint8) {
        if (err.length >= 4) {
            bytes4 sel = bytes4(err);
            if (sel == StepSlippage.selector) return N_SLIPPAGE;
            if (sel == StepGuard.selector) return N_GUARD;
        }
        return N_VENUE;
    }

    function _lastIndex(bool[] memory group) internal pure returns (uint256 last) {
        for (uint256 k; k < group.length; ++k) {
            if (group[k]) last = k;
        }
    }
}
