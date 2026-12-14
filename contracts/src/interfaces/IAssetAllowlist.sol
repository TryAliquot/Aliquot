// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IAssetAllowlist
/// @notice The verified-asset gate and the venue list. Addresses only, never symbols.
/// Additions wait ADD_DELAY and must be activated within PROPOSAL_TTL after that. Removals are immediate.
interface IAssetAllowlist {
    enum Status {
        None,
        Pending,
        Active,
        Removed
    }

    struct AssetInfo {
        Status status;
        uint8 decimals; // read from the token at proposal time
        uint64 activeAt; // timestamp at which a Pending asset can be activated
        uint128 maxLegUsdc; // cap for one leg in one payment, USDC units (6 decimals)
        uint16 defaultMaxSlippageBps; // used when a recipient leaves a leg's slippage at 0
        bytes32 priceRoute; // PriceGuard route id for this asset
    }

    function GOVERNOR() external view returns (address);
    function USDC() external view returns (address);
    function WHYPE() external view returns (address);
    function ADD_DELAY() external view returns (uint64);
    function PROPOSAL_TTL() external view returns (uint64);

    function isActive(address asset) external view returns (bool);
    function info(address asset) external view returns (AssetInfo memory);
    function isVenue(address target, bytes4 selector) external view returns (bool);
    function conversionsOff() external view returns (bool);
    function activeAssets() external view returns (address[] memory);
    function proposalOf(bytes32 proposalId) external view returns (uint8 kind, uint64 activeAt, bool done);

    // governor only
    function proposeAsset(address asset, uint128 maxLegUsdc, uint16 defaultMaxSlippageBps, bytes32 priceRoute)
        external
        returns (bytes32 proposalId);
    function removeAsset(address asset) external;
    function lowerLegCap(address asset, uint128 maxLegUsdc) external;
    function proposeLegCapRaise(address asset, uint128 maxLegUsdc) external returns (bytes32 proposalId);
    function proposeVenue(address target, bytes4 selector) external returns (bytes32 proposalId);
    function removeVenue(address target, bytes4 selector) external;
    function cancelProposal(bytes32 proposalId) external;
    function setConversionsOff(bool off) external;

    // anyone, after the delay
    function activate(bytes32 proposalId) external;

    event AssetProposed(bytes32 indexed proposalId, address indexed asset, uint64 activeAt);
    event AssetActivated(address indexed asset);
    event AssetRemoved(address indexed asset);
    event LegCapLowered(address indexed asset, uint128 maxLegUsdc);
    event LegCapRaiseProposed(bytes32 indexed proposalId, address indexed asset, uint128 maxLegUsdc, uint64 activeAt);
    event LegCapRaised(address indexed asset, uint128 maxLegUsdc);
    event VenueProposed(bytes32 indexed proposalId, address indexed target, bytes4 selector, uint64 activeAt);
    event VenueActivated(address indexed target, bytes4 selector);
    event VenueRemoved(address indexed target, bytes4 selector);
    event ProposalCancelled(bytes32 indexed proposalId);
    event ConversionsOff(bool off);

    error NotGovernor();
    error ZeroAddress();
    error NotAContract(address target);
    error AlreadyListed(address asset);
    error NotListed(address asset);
    error CoreAsset(address asset);
    error BadSlippage(uint16 bps);
    error NotARaise();
    error NotALowering();
    error UnknownProposal(bytes32 proposalId);
    error TooEarly(uint64 activeAt);
    error ProposalDone(bytes32 proposalId);
    /// @dev Addition to the brief: a proposal not activated within PROPOSAL_TTL of becoming due lapses.
    error ProposalExpired(bytes32 proposalId);
    /// @dev Addition to the brief: ADD_DELAY must sit inside [MIN_ADD_DELAY, MAX_ADD_DELAY].
    error BadDelay(uint64 delay);
}
