//! Encrypts a message when it is scheduled, so the homeserver can send the
//! ciphertext at the due time while every client is closed.

use matrix_sdk::Room;
use matrix_sdk::RoomMemberships;
use matrix_sdk::ruma::OwnedUserId;
use matrix_sdk::ruma::api::client::to_device::send_event_to_device;
use matrix_sdk::ruma::assign;
use matrix_sdk::ruma::events::AnyMessageLikeEventContent;
use matrix_sdk::ruma::serde::Raw;
use serde_json::value::RawValue;

use crate::ResultExt;
use crate::SignedIn;
use crate::protocol::{RpcCode, RpcError};

/// Serialises key sharing so two schedules never distribute one session twice.
static KEY_SHARING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

const LABEL: &str = "schedule_encrypt";

impl SignedIn {
    /// Encrypts `content` for `room` with its current Megolm session and
    /// returns the `m.room.encrypted` content. Devices that join the room
    /// after this call cannot read the message.
    pub(crate) async fn encrypt_for_schedule(
        &self,
        room: &Room,
        content: &RawValue,
    ) -> Result<Box<RawValue>, RpcError> {
        let _sharing = KEY_SHARING.lock().await;
        let client = self.client().clone();
        let base = self.base_client().await?;

        if !room.are_members_synced() {
            room.sync_members()
                .await
                .map_err(|error| self.core().rpc_error(LABEL, &error))?;
        }
        let members = self.active_room_members(&client, room).await?;

        self.refresh_device_keys(&client, &base, &members).await?;
        self.claim_one_time_keys(&client, &base, &members).await?;
        self.share_room_key(&client, &base, room).await?;

        let machine = base.olm_machine().await;
        let machine = machine.as_ref().ok_or(RpcCode::NotLoggedIn)?;
        let plain: Raw<AnyMessageLikeEventContent> = Raw::from_json(content.to_owned());
        let encrypted = machine
            .encrypt_room_event_raw(room.room_id(), "m.room.message", &plain)
            .await
            .or_failed(self.core(), LABEL)?;

        RawValue::from_string(encrypted.content.json().get().to_owned()).or_failed(self.core(), LABEL)
    }

    /// The members whose devices the room key has to reach.
    async fn active_room_members(
        &self,
        client: &matrix_sdk::Client,
        room: &Room,
    ) -> Result<Vec<OwnedUserId>, RpcError> {
        client
            .state_store()
            .get_user_ids(room.room_id(), RoomMemberships::ACTIVE)
            .await
            .or_failed(self.core(), LABEL)
    }

    /// Looks up the device keys of the members whose keys are unknown or stale.
    async fn refresh_device_keys(
        &self,
        client: &matrix_sdk::Client,
        base: &crate::session::SharedBaseClient,
        members: &[OwnedUserId],
    ) -> Result<(), RpcError> {
        let machine = base.olm_machine().await;
        let machine = machine.as_ref().ok_or(RpcCode::NotLoggedIn)?;

        let tracked = machine
            .store()
            .load_tracked_users()
            .await
            .or_failed(self.core(), LABEL)?;
        let unknown = members.iter().filter(|member| {
            tracked
                .iter()
                .find(|t| t.user_id == **member)
                .is_none_or(|t| t.dirty)
        });

        let (id, request) = machine.query_keys_for_users(unknown.map(|member| &**member));
        if request.device_keys.is_empty() {
            return Ok(());
        }
        let request = assign!(ruma::api::client::keys::get_keys::v3::Request::new(), {
            timeout: request.timeout,
            device_keys: request.device_keys
        });

        let response = client
            .send(request)
            .await
            .map_err(|error| self.core().rpc_error(LABEL, &error))?;
        machine
            .mark_request_as_sent(&id, &response)
            .await
            .or_failed(self.core(), LABEL)
    }

    /// Opens the Olm sessions that the room key travels inside of.
    async fn claim_one_time_keys(
        &self,
        client: &matrix_sdk::Client,
        base: &crate::session::SharedBaseClient,
        members: &[OwnedUserId],
    ) -> Result<(), RpcError> {
        let machine = base.olm_machine().await;
        let machine = machine.as_ref().ok_or(RpcCode::NotLoggedIn)?;
        let Some((id, request)) = machine
            .get_missing_sessions(members.iter().map(|member| &**member))
            .await
            .or_failed(self.core(), LABEL)?
        else {
            return Ok(());
        };

        let response = client
            .send(request)
            .await
            .map_err(|error| self.core().rpc_error(LABEL, &error))?;
        machine
            .mark_request_as_sent(&id, &response)
            .await
            .or_failed(self.core(), LABEL)
    }

    /// Distributes the current room key, dropping it again when the delivery
    /// fails: a session nobody received would only produce undecryptable text.
    async fn share_room_key(
        &self,
        client: &matrix_sdk::Client,
        base: &crate::session::SharedBaseClient,
        room: &Room,
    ) -> Result<(), RpcError> {
        let requests = base
            .share_room_key(room.room_id())
            .await
            .or_failed(self.core(), LABEL)?;

        for request in requests {
            let outgoing = send_event_to_device::v3::Request::new_raw(
                request.event_type.clone(),
                request.txn_id.clone(),
                request.messages.clone(),
            );
            let sent = client
                .send(outgoing)
                .await
                .map_err(|error| self.core().rpc_error(LABEL, &error));

            let machine = base.olm_machine().await;
            let machine = machine.as_ref().ok_or(RpcCode::NotLoggedIn)?;
            match sent {
                Ok(response) => {
                    machine
                        .mark_request_as_sent(&request.txn_id, &response)
                        .await
                        .or_failed(self.core(), LABEL)?;
                }
                Err(error) => {
                    machine
                        .discard_room_key(room.room_id())
                        .await
                        .or_failed(self.core(), LABEL)?;
                    return Err(error);
                }
            }
        }

        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use matrix_sdk::{
        ruma::{
            DeviceId, OwnedRoomId, TransactionId, UserId, device_id,
            events::room::message::RoomMessageEventContent, room_id, user_id,
        },
        test_utils::mocks::MatrixMockServer,
    };
    use matrix_sdk_test::{JoinedRoomBuilder, event_factory::EventFactory};
    use matrix_sdk_ui::sync_service::SyncService;
    use serde_json::{Value, json};
    use wiremock::{
        Mock, ResponseTemplate,
        matchers::{header, method, path, path_regex},
    };

    use crate::{Core, store::MemorySessionStore};

    const SECRET: &str = "the plaintext that must stay off the wire";
    const OWN_TOKEN: &str = "1234";

    /// A `Core` whose account is `client`, registered under `store_id` so
    /// that `SignedIn::base_client` resolves.
    async fn core_for(
        server: &MatrixMockServer,
        client: &matrix_sdk::Client,
        store: &tempfile::TempDir,
        store_id: &str,
    ) -> Arc<Core> {
        let (core, _events) = Core::new(
            store.path().to_str().unwrap(),
            Box::new(MemorySessionStore::default()),
        );
        *core.accounts.lock().await = Some(crate::session::AccountRegistry::empty());
        let persisted = crate::session::current_session(client, server.server().uri()).unwrap();
        core.persist("a1", store_id, &persisted, None)
            .await
            .unwrap();
        crate::test_support::set_session(
            &core,
            Some(crate::session::Session {
                account_id: "a1".to_owned(),
                client: client.clone(),
                sync_service: Arc::new(
                    SyncService::builder(client.clone()).build().await.unwrap(),
                ),
                homeserver: server.server().uri(),
                oauth: false,
                state: Arc::default(),
            }),
        );
        core
    }

    /// Mounts the `/versions` and homeserver capabilities responses that
    /// advertise delayed event support.
    async fn mount_delayed_event_support(server: &MatrixMockServer) {
        Mock::given(method("GET"))
            .and(path("/_matrix/client/versions"))
            .respond_with(ResponseTemplate::new(200).set_body_json(
                json!({"versions": ["v1.13"], "unstable_features": {"org.matrix.msc4140": true}}),
            ))
            .mount(server.server())
            .await;
        server
            .mock_get_homeserver_capabilities()
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "capabilities": {
                    "org.matrix.msc4140.delayed_events": {
                        "max_delay_ms": 86_400_000,
                        "max_scheduled": 10
                    }
                }
            })))
            .mount()
            .await;
    }

    fn body_of(request: &wiremock::Request) -> Value {
        serde_json::from_slice(&request.body).unwrap_or(Value::Null)
    }

    fn assert_ciphertext_only(requests: &[wiremock::Request]) {
        let scheduled: Vec<_> = requests
            .iter()
            .filter(|request| {
                request.method == "PUT" && request.url.path().contains("/send/m.room.encrypted/")
            })
            .collect();
        assert_eq!(scheduled.len(), 1);
        let content = body_of(scheduled[0]);
        assert_eq!(content["algorithm"], "m.megolm.v1.aes-sha2");
        assert!(
            content["ciphertext"]
                .as_str()
                .is_some_and(|c| !c.is_empty())
        );
        assert!(content.get("body").is_none());
        for request in requests {
            assert!(
                !String::from_utf8_lossy(&request.body).contains(SECRET),
                "plaintext leaked in {}",
                request.url.path()
            );
        }
    }

    fn assert_room_key_shared(
        requests: &[wiremock::Request],
        bob_id: &UserId,
        bob_device: &DeviceId,
    ) {
        let key_shares: Vec<_> = requests
            .iter()
            .filter(|request| {
                request.method == "PUT" && request.url.path().contains("/sendToDevice/")
            })
            .collect();
        assert!(
            key_shares
                .iter()
                .any(|request| body_of(request)["messages"][bob_id.as_str()]
                    .get(bob_device.as_str())
                    .is_some()),
            "no room key was sent to Bob's device"
        );
    }

    #[tokio::test]
    async fn an_encrypted_room_schedules_ciphertext_and_shares_the_room_key() {
        let server = MatrixMockServer::new().await;
        let room_id: OwnedRoomId = room_id!("!crypt:example.org").to_owned();
        let own_id = user_id!("@example:localhost");
        let bob_id = user_id!("@bob:example.org");
        let bob_device = device_id!("BOBDEVICE");

        // Alice, the logged-in user, uploads keys under the default token,
        // which the crypto preset does not know.
        Mock::given(method("POST"))
            .and(path_regex(r"/keys/upload"))
            .and(header(
                "authorization",
                format!("Bearer {OWN_TOKEN}").as_str(),
            ))
            .respond_with(
                ResponseTemplate::new(200)
                    .set_body_json(json!({"one_time_key_counts": {"signed_curve25519": 50}})),
            )
            .with_priority(1)
            .mount(server.server())
            .await;
        server.mock_crypto_endpoints_preset().await;

        let bob = server
            .client_builder_for_crypto_end_to_end(bob_id, bob_device)
            .build()
            .await;
        server.mock_sync().ok_and_run(&bob, |_| {}).await;

        let store = tempfile::tempdir().unwrap();
        let store_id = format!(
            "{}-{}",
            store.path().to_str().unwrap(),
            TransactionId::new()
        );
        let client = crate::session::mock_account_client(&server, &store_id).await;
        client.reset_supported_versions().await.unwrap();
        mount_delayed_event_support(&server).await;

        let factory = EventFactory::new().room(&room_id).sender(own_id);
        server
            .sync_room(
                &client,
                JoinedRoomBuilder::new(&room_id)
                    .add_state_event(factory.room_encryption())
                    .add_state_bulk([
                        factory.member(own_id).into_raw(),
                        factory.member(bob_id).into_raw(),
                    ]),
            )
            .await;
        server
            .mock_room_state_encryption()
            .encrypted()
            .mount()
            .await;
        server
            .mock_get_members()
            .ok(vec![
                factory.member(own_id).into_raw(),
                factory.member(bob_id).into_raw(),
            ])
            .mount()
            .await;
        Mock::given(method("PUT"))
            .and(path_regex(r"/sendToDevice/m\.room\.encrypted/"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({})))
            .mount(server.server())
            .await;
        Mock::given(method("PUT"))
            .and(path_regex(r"/rooms/.*/send/m\.room\.encrypted/"))
            .and(wiremock::matchers::body_partial_json(
                json!({"algorithm": "m.megolm.v1.aes-sha2"}),
            ))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({"delay_id": "sealed"})))
            .expect(1)
            .mount(server.server())
            .await;

        let core = core_for(&server, &client, &store, &store_id).await;
        let session = core.signed_in().unwrap();
        let delay_id = session
            .schedule_message(
                &room_id,
                RoomMessageEventContent::text_plain(SECRET),
                60_000,
                None,
            )
            .await
            .unwrap();
        assert_eq!(delay_id, "sealed");

        let requests = server.server().received_requests().await.unwrap();
        assert_ciphertext_only(&requests);
        assert_room_key_shared(&requests, bob_id, bob_device);
    }
}
