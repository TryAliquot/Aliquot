// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {AssetAllowlist} from "../src/AssetAllowlist.sol";
import {FeeVault} from "../src/FeeVault.sol";
import {MixRegistry} from "../src/MixRegistry.sol";
import {TagBinding} from "../src/TagBinding.sol";
import {PriceGuard} from "../src/PriceGuard.sol";
import {TagRouter} from "../src/TagRouter.sol";
import {NativeTagAdapter} from "../src/adapters/NativeTagAdapter.sol";
import {ShadowTagAdapter} from "../src/adapters/ShadowTagAdapter.sol";
import {ITagAdapter} from "../src/interfaces/ITagAdapter.sol";
import {IPriceGuard} from "../src/interfaces/IPriceGuard.sol";
import {ElysiumAddresses as A} from "./Config.sol";

/// @notice Deploys Aliquot v1.0 to Elysium. NOT RUN: nothing is deployed yet (see deployments/README.md).
/// The governor must be a Safe (code at the address). Every add or raise then waits ADD_DELAY (48 h).
/// Usage (by the team, with a hardware wallet): forge script script/Deploy.s.sol --rpc-url ely --ledger --broadcast
contract Deploy is Script {
    error GovernorNotAContract(address governor);
    error WrongChain(uint256 chainId);

    struct Deployment {
        AssetAllowlist allowlist;
        FeeVault feeVault;
        MixRegistry mixes;
        TagBinding binding;
        PriceGuard guard;
        TagRouter router;
    }

    function run() external {
        if (block.chainid != A.CHAIN_ID) revert WrongChain(block.chainid);
        address governor = vm.envAddress("ALIQUOT_GOVERNOR_SAFE");
        if (governor.code.length == 0) revert GovernorNotAContract(governor);
        vm.startBroadcast();
        Deployment memory d = deployAll(governor);
        vm.stopBroadcast();
        _print(d);
    }

    /// @dev The one deployment path, shared with DeployLocal (anvil fork tests) so tests exercise what ships.
    function deployAll(address governor) internal returns (Deployment memory d) {
        d.allowlist = new AssetAllowlist(governor, A.USDC, A.WHYPE, A.ADD_DELAY);
        d.feeVault = new FeeVault(governor, A.ADD_DELAY);
        d.mixes = new MixRegistry(address(d.allowlist));

        bytes32[] memory ids = new bytes32[](2);
        ids[0] = keccak256("ely");
        ids[1] = keccak256("hl-shadow");
        ITagAdapter[] memory ads = new ITagAdapter[](2);
        ads[0] = new NativeTagAdapter(A.ELY_NAMES);
        ads[1] = new ShadowTagAdapter(A.HL_SHADOW);
        uint64[] memory ages = new uint64[](2);
        ages[1] = 1 days; // PROPOSED: a shadow older than a day is too stale to bind or pay
        d.binding = new TagBinding(governor, A.ADD_DELAY, ids, ads, ages);

        (bytes32[] memory rids, IPriceGuard.Route[] memory routes) = A.routes();
        d.guard = new PriceGuard(
            address(d.allowlist),
            governor,
            A.V4_STATE_VIEW,
            A.TWAP_WINDOW,
            A.AGREE_BAND_BPS,
            rids,
            routes,
            A.RATIO_HI_HARD_CAP
        );
        d.router = new TagRouter(
            address(d.allowlist),
            address(d.guard),
            address(d.mixes),
            address(d.binding),
            address(d.feeVault),
            A.PERMIT2,
            address(0),
            address(0),
            A.LEG_GAS_BUDGET
        );
    }

    function _print(Deployment memory d) internal pure {
        console2.log("ALLOWLIST_ADDRESS", address(d.allowlist));
        console2.log("FEE_VAULT_ADDRESS", address(d.feeVault));
        console2.log("MIX_REGISTRY_ADDRESS", address(d.mixes));
        console2.log("TAG_BINDING_ADDRESS", address(d.binding));
        console2.log("PRICE_GUARD_ADDRESS", address(d.guard));
        console2.log("ROUTER_ADDRESS", address(d.router));
    }
}

/// @notice Anvil-fork deployment for the backend end-to-end test (backend/tests/e2e.anvil.test.ts). The governor is
/// the broadcasting account, which must be anvil's public test account #0: its key is published, so a deployment
/// from it is worthless as an official one and is refused for any other sender.
contract DeployLocal is Deploy {
    address internal constant ANVIL_ACCOUNT_0 = 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266;

    error NotAnvilTestAccount(address sender);

    function runLocal() external {
        if (block.chainid != A.CHAIN_ID) revert WrongChain(block.chainid);
        if (msg.sender != ANVIL_ACCOUNT_0) revert NotAnvilTestAccount(msg.sender);
        vm.startBroadcast();
        Deployment memory d = deployAll(msg.sender);
        vm.stopBroadcast();
        _print(d);
    }
}
