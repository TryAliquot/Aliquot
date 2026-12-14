// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ITagAdapter} from "./ITagAdapter.sol";

/// @title ITagBinding
/// @notice The payment destination for a tag. A tag is payable only after its live owner binds it.
interface ITagBinding {
    struct Binding {
        address destination;
        address binder;
        uint64 boundAt;
    }

    function GOVERNOR() external view returns (address);
    function ADD_DELAY() external view returns (uint64);
    function adapterOf(bytes32 registryId) external view returns (ITagAdapter);
    function maxShadowAge(bytes32 registryId) external view returns (uint64);
    function isEnabled(bytes32 registryId) external view returns (bool);

    function bind(bytes32 registryId, bytes32 node, address destination) external;
    function bindBySig(
        bytes32 registryId,
        bytes32 node,
        address destination,
        uint256 nonce,
        uint256 deadline,
        bytes calldata sig
    ) external;
    function unbind(bytes32 registryId, bytes32 node) external;
    function nonces(address owner) external view returns (uint256);

    function resolveDestination(bytes32 registryId, bytes32 node)
        external
        view
        returns (address destination, address owner);
    function bindingOf(bytes32 tagHash) external view returns (Binding memory);

    function proposeAdapter(bytes32 registryId, ITagAdapter adapter, uint64 maxShadowAge_) external;
    function activateAdapter(bytes32 registryId) external;
    function disableRegistry(bytes32 registryId) external;

    event Bound(
        bytes32 indexed tagHash, bytes32 indexed registryId, bytes32 node, address indexed binder, address destination
    );
    event Unbound(bytes32 indexed tagHash);
    event AdapterProposed(bytes32 indexed registryId, address adapter, uint64 activeAt);
    event AdapterActivated(bytes32 indexed registryId, address adapter);
    event RegistryDisabled(bytes32 indexed registryId);

    error UnknownRegistry(bytes32 registryId);
    error RegistryIsDisabled(bytes32 registryId);
    error RegistryIdTaken(bytes32 registryId);
    error NotLiveOwner();
    error TagNotActive();
    error TagTooStale(uint64 freshness);
    error NotBound();
    error BinderNoLongerOwner();
    error ZeroDestination();
    error BadNonce();
    error Expired();
    error BadSignature();
    error TooEarly(uint64 activeAt);
    /// @dev Additions to the brief.
    error NotGovernor();
    error ZeroAddress();
    error AdapterIdMismatch(bytes32 registryId, bytes32 adapterId);
    error ProposalExpired(bytes32 registryId);
    error BadDelay(uint64 delay);
    error LengthMismatch();
}
