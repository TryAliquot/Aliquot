// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {EnumerableSet} from "@openzeppelin/contracts/utils/structs/EnumerableSet.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {IAssetAllowlist} from "./interfaces/IAssetAllowlist.sol";

/// @title AssetAllowlist
/// @notice The verified-asset gate and the venue list for Aliquot settlement.
/// @dev Additions wait ADD_DELAY; removals, cap lowerings and cancellations are immediate. A compromised governor key
/// can shrink the set at once but cannot push a look-alike asset or venue into use before the delay has passed.
/// Non-upgradeable; the governor is an immutable multisig.
contract AssetAllowlist is IAssetAllowlist {
    using EnumerableSet for EnumerableSet.AddressSet;

    uint8 internal constant KIND_ASSET = 1;
    uint8 internal constant KIND_CAP_RAISE = 2;
    uint8 internal constant KIND_VENUE = 3;

    uint16 public constant MIN_DEFAULT_SLIPPAGE_BPS = 10;
    uint16 public constant MAX_DEFAULT_SLIPPAGE_BPS = 300;
    uint64 public constant MIN_ADD_DELAY = 1 days;
    uint64 public constant MAX_ADD_DELAY = 30 days;

    /// @notice Starting parameters for WHYPE, which is Active from deployment ("Starting numbers" in the brief).
    uint128 public constant WHYPE_INITIAL_LEG_CAP_USDC = 10_000e6;
    uint16 public constant WHYPE_DEFAULT_SLIPPAGE_BPS = 50;
    bytes32 public constant ROUTE_USDC = "USDC";
    bytes32 public constant ROUTE_HYPE = "HYPE";

    address public immutable GOVERNOR;
    address public immutable USDC;
    address public immutable WHYPE;
    uint64 public immutable ADD_DELAY;
    uint64 public constant PROPOSAL_TTL = 7 days;

    struct Proposal {
        uint8 kind;
        bool done;
        uint64 activeAt;
        address target;
        bytes4 selector;
        uint128 maxLegUsdc;
        uint16 defaultMaxSlippageBps;
        bytes32 priceRoute;
    }

    mapping(address asset => AssetInfo) internal _info;
    mapping(address target => mapping(bytes4 selector => bool)) internal _venue;
    mapping(bytes32 proposalId => Proposal) internal _proposals;
    EnumerableSet.AddressSet internal _active;
    bool public conversionsOff;

    modifier onlyGovernor() {
        if (msg.sender != GOVERNOR) revert NotGovernor();
        _;
    }

    constructor(address governor, address usdc, address whype, uint64 addDelay) {
        if (governor == address(0) || usdc == address(0) || whype == address(0)) revert ZeroAddress();
        if (usdc.code.length == 0) revert NotAContract(usdc);
        if (whype.code.length == 0) revert NotAContract(whype);
        if (addDelay < MIN_ADD_DELAY || addDelay > MAX_ADD_DELAY) revert BadDelay(addDelay);
        GOVERNOR = governor;
        USDC = usdc;
        WHYPE = whype;
        ADD_DELAY = addDelay;

        _info[usdc] = AssetInfo({
            status: Status.Active,
            decimals: _readDecimals(usdc),
            activeAt: uint64(block.timestamp),
            maxLegUsdc: type(uint128).max,
            defaultMaxSlippageBps: 0,
            priceRoute: ROUTE_USDC
        });
        _info[whype] = AssetInfo({
            status: Status.Active,
            decimals: _readDecimals(whype),
            activeAt: uint64(block.timestamp),
            maxLegUsdc: WHYPE_INITIAL_LEG_CAP_USDC,
            defaultMaxSlippageBps: WHYPE_DEFAULT_SLIPPAGE_BPS,
            priceRoute: ROUTE_HYPE
        });
        // slither-disable-next-line unused-return
        _active.add(usdc);
        // slither-disable-next-line unused-return
        _active.add(whype);
        emit AssetActivated(usdc);
        emit AssetActivated(whype);
    }

    // ------------------------------------------------------------------ views

    function isActive(address asset) external view returns (bool) {
        // slither-disable-next-line incorrect-equality
        return _info[asset].status == Status.Active;
    }

    function info(address asset) external view returns (AssetInfo memory) {
        return _info[asset];
    }

    function isVenue(address target, bytes4 selector) external view returns (bool) {
        return _venue[target][selector];
    }

    function activeAssets() external view returns (address[] memory) {
        return _active.values();
    }

    function proposalOf(bytes32 proposalId) external view returns (uint8 kind, uint64 activeAt, bool done) {
        Proposal storage p = _proposals[proposalId];
        return (p.kind, p.activeAt, p.done);
    }

    // ------------------------------------------------------------------ governor

    function proposeAsset(address asset, uint128 maxLegUsdc, uint16 defaultMaxSlippageBps, bytes32 priceRoute)
        external
        onlyGovernor
        returns (bytes32 proposalId)
    {
        if (asset == address(0)) revert ZeroAddress();
        if (asset.code.length == 0) revert NotAContract(asset);
        Status s = _info[asset].status;
        if (s == Status.Pending || s == Status.Active) revert AlreadyListed(asset);
        if (defaultMaxSlippageBps < MIN_DEFAULT_SLIPPAGE_BPS || defaultMaxSlippageBps > MAX_DEFAULT_SLIPPAGE_BPS) {
            revert BadSlippage(defaultMaxSlippageBps);
        }
        uint8 decimals = _readDecimals(asset);
        uint64 activeAt = uint64(block.timestamp) + ADD_DELAY;
        proposalId = _id(KIND_ASSET, asset, bytes4(0), maxLegUsdc, defaultMaxSlippageBps, priceRoute, activeAt);
        _storeProposal(
            proposalId,
            Proposal({
                kind: KIND_ASSET,
                done: false,
                activeAt: activeAt,
                target: asset,
                selector: bytes4(0),
                maxLegUsdc: maxLegUsdc,
                defaultMaxSlippageBps: defaultMaxSlippageBps,
                priceRoute: priceRoute
            })
        );
        _info[asset] = AssetInfo({
            status: Status.Pending,
            decimals: decimals,
            activeAt: activeAt,
            maxLegUsdc: maxLegUsdc,
            defaultMaxSlippageBps: defaultMaxSlippageBps,
            priceRoute: priceRoute
        });
        emit AssetProposed(proposalId, asset, activeAt);
    }

    function removeAsset(address asset) external onlyGovernor {
        if (asset == USDC || asset == WHYPE) revert CoreAsset(asset);
        AssetInfo storage a = _info[asset];
        if (a.status != Status.Pending && a.status != Status.Active) revert NotListed(asset);
        a.status = Status.Removed;
        // slither-disable-next-line unused-return
        _active.remove(asset);
        emit AssetRemoved(asset);
    }

    function lowerLegCap(address asset, uint128 maxLegUsdc) external onlyGovernor {
        AssetInfo storage a = _info[asset];
        if (a.status != Status.Active) revert NotListed(asset);
        if (maxLegUsdc >= a.maxLegUsdc) revert NotALowering();
        a.maxLegUsdc = maxLegUsdc;
        emit LegCapLowered(asset, maxLegUsdc);
    }

    function proposeLegCapRaise(address asset, uint128 maxLegUsdc) external onlyGovernor returns (bytes32 proposalId) {
        AssetInfo storage a = _info[asset];
        if (a.status != Status.Active) revert NotListed(asset);
        if (maxLegUsdc <= a.maxLegUsdc) revert NotARaise();
        uint64 activeAt = uint64(block.timestamp) + ADD_DELAY;
        proposalId = _id(KIND_CAP_RAISE, asset, bytes4(0), maxLegUsdc, 0, bytes32(0), activeAt);
        _storeProposal(
            proposalId,
            Proposal({
                kind: KIND_CAP_RAISE,
                done: false,
                activeAt: activeAt,
                target: asset,
                selector: bytes4(0),
                maxLegUsdc: maxLegUsdc,
                defaultMaxSlippageBps: 0,
                priceRoute: bytes32(0)
            })
        );
        emit LegCapRaiseProposed(proposalId, asset, maxLegUsdc, activeAt);
    }

    function proposeVenue(address target, bytes4 selector) external onlyGovernor returns (bytes32 proposalId) {
        if (target == address(0)) revert ZeroAddress();
        if (target.code.length == 0) revert NotAContract(target);
        if (_venue[target][selector]) revert AlreadyListed(target);
        uint64 activeAt = uint64(block.timestamp) + ADD_DELAY;
        proposalId = _id(KIND_VENUE, target, selector, 0, 0, bytes32(0), activeAt);
        _storeProposal(
            proposalId,
            Proposal({
                kind: KIND_VENUE,
                done: false,
                activeAt: activeAt,
                target: target,
                selector: selector,
                maxLegUsdc: 0,
                defaultMaxSlippageBps: 0,
                priceRoute: bytes32(0)
            })
        );
        emit VenueProposed(proposalId, target, selector, activeAt);
    }

    function removeVenue(address target, bytes4 selector) external onlyGovernor {
        if (!_venue[target][selector]) revert NotListed(target);
        _venue[target][selector] = false;
        emit VenueRemoved(target, selector);
    }

    function cancelProposal(bytes32 proposalId) external onlyGovernor {
        Proposal storage p = _proposals[proposalId];
        if (p.kind == 0) revert UnknownProposal(proposalId);
        if (p.done) revert ProposalDone(proposalId);
        p.done = true;
        if (p.kind == KIND_ASSET && _info[p.target].status == Status.Pending) {
            // a cancelled asset can be proposed again from scratch
            delete _info[p.target];
        }
        emit ProposalCancelled(proposalId);
    }

    /// @notice The only operator switch. It stops new conversions; it cannot touch a payment in flight.
    function setConversionsOff(bool off) external onlyGovernor {
        conversionsOff = off;
        emit ConversionsOff(off);
    }

    // ------------------------------------------------------------------ anyone

    function activate(bytes32 proposalId) external {
        Proposal storage p = _proposals[proposalId];
        if (p.kind == 0) revert UnknownProposal(proposalId);
        if (p.done) revert ProposalDone(proposalId);
        if (block.timestamp < p.activeAt) revert TooEarly(p.activeAt);
        if (block.timestamp > uint256(p.activeAt) + PROPOSAL_TTL) revert ProposalExpired(proposalId);
        p.done = true;

        if (p.kind == KIND_ASSET) {
            AssetInfo storage a = _info[p.target];
            if (a.status != Status.Pending || a.activeAt != p.activeAt) revert NotListed(p.target);
            a.status = Status.Active;
            // slither-disable-next-line unused-return
            _active.add(p.target);
            emit AssetActivated(p.target);
        } else if (p.kind == KIND_CAP_RAISE) {
            AssetInfo storage a = _info[p.target];
            if (a.status != Status.Active) revert NotListed(p.target);
            a.maxLegUsdc = p.maxLegUsdc;
            emit LegCapRaised(p.target, p.maxLegUsdc);
        } else {
            _venue[p.target][p.selector] = true;
            emit VenueActivated(p.target, p.selector);
        }
    }

    // ------------------------------------------------------------------ internal

    function _storeProposal(bytes32 proposalId, Proposal memory p) internal {
        // Same parameters in the same block give the same id; the second call is a duplicate.
        if (_proposals[proposalId].kind != 0) revert AlreadyListed(p.target);
        _proposals[proposalId] = p;
    }

    function _id(
        uint8 kind,
        address target,
        bytes4 selectorOrZero,
        uint128 maxLegUsdc,
        uint16 defaultMaxSlippageBps,
        bytes32 priceRoute,
        uint64 activeAt
    ) internal pure returns (bytes32) {
        return keccak256(
            abi.encode(kind, target, selectorOrZero, maxLegUsdc, defaultMaxSlippageBps, priceRoute, activeAt)
        );
    }

    function _readDecimals(address token) internal view returns (uint8) {
        try IERC20Metadata(token).decimals() returns (uint8 d) {
            return d;
        } catch {
            revert NotAContract(token);
        }
    }
}
