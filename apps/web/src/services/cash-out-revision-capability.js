// Independent opt-in writer observation, never transaction eligibility or authority.
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export function cashOutRevisionCapability(envelope) {
    return record(envelope?.capabilities) && record(envelope.capabilities.cashOutRevision) &&
        envelope.capabilities.cashOutRevision.available === true;
}
