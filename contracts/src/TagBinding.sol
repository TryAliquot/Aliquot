// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {ITagBinding} from "./interfaces/ITagBinding.sol";
import {ITagAdapter} from "./interfaces/ITagAdapter.sol";

/// @title TagBinding
/// @notice The payment destination for a tag. A tag is payable only after its live owner binds it, and only while the
/// binder is still the live owner (the freshness rule, parts 1 and 4). Read-only against the public registries.
/// @dev Adapters are fixed per registry id. A new registry is added under a new id behind ADD_DELAY; an id can be
/// switched off at once and is never re-pointed.
contract TagBinding is ITagBinding, EIP712 {
    uint64 public constant MIN_ADD_DELAY = 1 days;
    uint64 public constant MAX_ADD_DELAY = 30 days;
    uint64 public constant PROPOSAL_TTL = 7 days;
    bytes32 public constant BIND_TYPEHASH =
        keccak256("Bind(bytes32 registryId,bytes32 node,address destination,uint256 nonce,uint256 deadline)");

    struct Registry {
        ITagAdapter adapter;
        uint64 maxShadowAge;
        uint64 activeAt; // nonzero while pending
        bool enabled;
        bool disabled; // permanent
    }

    address public immutable GOVERNOR;
    uint64 public immutable ADD_DELAY;

    mapping(bytes32 registryId => Registry) internal _registries;
    mapping(bytes32 tagHash => Binding) internal _bindings;
    mapping(address owner => uint256) public nonces;

    modifier onlyGovernor() {
        if (msg.sender != GOVERNOR) revert NotGovernor();
        _;
    }

    constructor(
        address governor,
        uint64 addDelay,
        bytes32[] memory registryIds,
        ITagAdapter[] memory adapters,
        uint64[] memory maxShadowAges
    ) EIP712("Aliquot TagBinding", "1") {
        if (governor == address(0)) revert ZeroAddress();
        if (addDelay < MIN_ADD_DELAY || addDelay > MAX_ADD_DELAY) revert BadDelay(addDelay);
        if (registryIds.length != adapters.length || registryIds.length != maxShadowAges.length) {
            revert LengthMismatch();
        }
        GOVERNOR = governor;
        ADD_DELAY = addDelay;
        for (uint256 i; i < registryIds.length; ++i) {
            bytes32 id = registryIds[i];
            _checkNew(id, adapters[i]);
            _registries[id] = Registry({
                adapter: adapters[i], maxShadowAge: maxShadowAges[i], activeAt: 0, enabled: true, disabled: false
            });
            emit AdapterActivated(id, address(adapters[i]));
        }
    }

    // ------------------------------------------------------------------ views

    function adapterOf(bytes32 registryId) external view returns (ITagAdapter) {
        return _registries[registryId].adapter;
    }

    function maxShadowAge(bytes32 registryId) external view returns (uint64) {
        return _registries[registryId].maxShadowAge;
    }

    function isEnabled(bytes32 registryId) external view returns (bool) {
        Registry storage r = _registries[registryId];
        return r.enabled && !r.disabled;
    }

    function bindingOf(bytes32 tagHash) external view returns (Binding memory) {
        return _bindings[tagHash];
    }

    function tagHashOf(bytes32 registryId, bytes32 node) public pure returns (bytes32) {
        return keccak256(abi.encode(registryId, node));
    }

    function DOMAIN_SEPARATOR() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    /// @notice Reverts unless every part of the on-chain freshness rule holds. Never returns a guess.
    function resolveDestination(bytes32 registryId, bytes32 node)
        external
        view
        returns (address destination, address owner)
    {
        ITagAdapter.TagState memory s = _liveState(registryId, node);
        Binding storage b = _bindings[tagHashOf(registryId, node)];
        if (b.destination == address(0)) revert NotBound();
        if (b.binder != s.owner) revert BinderNoLongerOwner();
        return (b.destination, s.owner);
    }

    // ------------------------------------------------------------------ owner actions

    function bind(bytes32 registryId, bytes32 node, address destination) external {
        if (destination == address(0)) revert ZeroDestination();
        ITagAdapter.TagState memory s = _liveState(registryId, node);
        if (s.owner != msg.sender) revert NotLiveOwner();
        _bind(registryId, node, msg.sender, destination);
    }

    function bindBySig(
        bytes32 registryId,
        bytes32 node,
        address destination,
        uint256 nonce,
        uint256 deadline,
        bytes calldata sig
    ) external {
        if (destination == address(0)) revert ZeroDestination();
        if (block.timestamp > deadline) revert Expired();
        ITagAdapter.TagState memory s = _liveState(registryId, node);
        address owner = s.owner;
        if (nonce != nonces[owner]) revert BadNonce();
        bytes32 digest =
            _hashTypedDataV4(keccak256(abi.encode(BIND_TYPEHASH, registryId, node, destination, nonce, deadline)));
        if (!SignatureChecker.isValidSignatureNow(owner, digest, sig)) revert BadSignature();
        unchecked {
            nonces[owner] = nonce + 1;
        }
        _bind(registryId, node, owner, destination);
    }

    /// @notice The binder can always unbind. The live owner can unbind a binding left by a previous owner.
    function unbind(bytes32 registryId, bytes32 node) external {
        bytes32 tagHash = tagHashOf(registryId, node);
        Binding storage b = _bindings[tagHash];
        if (b.destination == address(0)) revert NotBound();
        if (msg.sender != b.binder) {
            Registry storage r = _registries[registryId];
            if (address(r.adapter) == address(0)) revert NotLiveOwner();
            ITagAdapter.TagState memory s = r.adapter.resolve(node);
            if (!s.active || s.owner != msg.sender) revert NotLiveOwner();
        }
        delete _bindings[tagHash];
        emit Unbound(tagHash);
    }

    // ------------------------------------------------------------------ governor

    function proposeAdapter(bytes32 registryId, ITagAdapter adapter, uint64 maxShadowAge_) external onlyGovernor {
        _checkNew(registryId, adapter);
        uint64 activeAt = uint64(block.timestamp) + ADD_DELAY;
        _registries[registryId] = Registry({
            adapter: adapter, maxShadowAge: maxShadowAge_, activeAt: activeAt, enabled: false, disabled: false
        });
        emit AdapterProposed(registryId, address(adapter), activeAt);
    }

    function activateAdapter(bytes32 registryId) external {
        Registry storage r = _registries[registryId];
        if (r.disabled) revert RegistryIsDisabled(registryId);
        if (address(r.adapter) == address(0) || r.activeAt == 0) revert UnknownRegistry(registryId);
        if (block.timestamp < r.activeAt) revert TooEarly(r.activeAt);
        if (block.timestamp > uint256(r.activeAt) + PROPOSAL_TTL) revert ProposalExpired(registryId);
        r.activeAt = 0;
        r.enabled = true;
        emit AdapterActivated(registryId, address(r.adapter));
    }

    /// @notice Immediate and permanent: payments by tag for this id revert from this block on.
    function disableRegistry(bytes32 registryId) external onlyGovernor {
        Registry storage r = _registries[registryId];
        if (address(r.adapter) == address(0)) revert UnknownRegistry(registryId);
        if (r.disabled) revert RegistryIsDisabled(registryId);
        r.disabled = true;
        r.enabled = false;
        r.activeAt = 0;
        emit RegistryDisabled(registryId);
    }

    // ------------------------------------------------------------------ internal

    function _checkNew(bytes32 registryId, ITagAdapter adapter) internal view {
        if (address(adapter) == address(0)) revert ZeroAddress();
        if (address(_registries[registryId].adapter) != address(0)) revert RegistryIdTaken(registryId);
        bytes32 adapterId = adapter.registryId();
        if (adapterId != registryId) revert AdapterIdMismatch(registryId, adapterId);
    }

    function _liveState(bytes32 registryId, bytes32 node) internal view returns (ITagAdapter.TagState memory s) {
        Registry storage r = _registries[registryId];
        if (address(r.adapter) == address(0)) revert UnknownRegistry(registryId);
        if (r.disabled) revert RegistryIsDisabled(registryId);
        if (!r.enabled) revert UnknownRegistry(registryId);
        s = r.adapter.resolve(node);
        if (!s.materialized || !s.active || s.owner == address(0)) revert TagNotActive();
        if (r.maxShadowAge != 0 && s.freshness > r.maxShadowAge) revert TagTooStale(s.freshness);
    }

    function _bind(bytes32 registryId, bytes32 node, address binder, address destination) internal {
        bytes32 tagHash = tagHashOf(registryId, node);
        _bindings[tagHash] = Binding({destination: destination, binder: binder, boundAt: uint64(block.timestamp)});
        emit Bound(tagHash, registryId, node, binder, destination);
    }
}
