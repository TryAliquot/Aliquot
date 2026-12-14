// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ITagAdapter} from "../interfaces/ITagAdapter.sol";
import {INativeNameRegistry} from "../interfaces/external/IExternal.sol";

/// @title NativeTagAdapter
/// @notice Read-only adapter for the native `.ely` registry. node = keccak256(bytes(label)), the registry's own id.
/// @dev A name inside the registry's grace period is inactive, because the registry itself reports it expired
/// (ownerOf reverts). Never reverts.
contract NativeTagAdapter is ITagAdapter {
    bytes32 public constant registryId = keccak256("ely");
    address public immutable registry;

    error RegistryNotAContract(address registry);

    constructor(address registry_) {
        if (registry_.code.length == 0) revert RegistryNotAContract(registry_);
        registry = registry_;
    }

    function resolve(bytes32 node) external view returns (TagState memory s) {
        uint256 id = uint256(node);
        (bool ok, bytes memory ret) = registry.staticcall(abi.encodeCall(INativeNameRegistry.expiries, (id)));
        if (!ok || ret.length < 32) return s;
        uint256 expiry = abi.decode(ret, (uint256));
        if (expiry > type(uint64).max) return s;
        s.expiry = uint64(expiry);
        s.materialized = expiry != 0;
        s.active = expiry > block.timestamp;
        if (s.active) {
            (ok, ret) = registry.staticcall(abi.encodeCall(INativeNameRegistry.ownerOf, (id)));
            if (ok && ret.length >= 32) {
                uint256 word = abi.decode(ret, (uint256));
                if (word <= type(uint160).max) s.owner = address(uint160(word));
            }
            if (s.owner == address(0)) s.active = false;
        }
        // s.freshness stays 0: the native registry has no cross-chain lag
    }
}
