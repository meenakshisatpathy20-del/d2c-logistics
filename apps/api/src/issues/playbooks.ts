import { groupOf, type Group } from './issue-rules.js';

/**
 * F1: the steps for each kind of case, the same every time: who does what, by when, and what
 * the agent may do on its own. A case type without its own playbook uses its group's.
 */
export type Step = { who: 'AGENT' | 'OURS' | 'COURIER' | 'VENDOR' | 'CUSTOMER'; do: string; within: string };
export type Playbook = { title: string; steps: Step[]; closesWhen: string; agentMay: string[]; personOnly: string[] };

const GROUP_BOOK: Record<Group, Playbook> = {
  PICKUPS: {
    title: 'Pickup not done',
    steps: [
      { who: 'AGENT', do: 'Ask the courier in its group for the executive and a time today', within: 'at once' },
      { who: 'COURIER', do: 'Send the name and time, or the reason', within: '2 hours' },
      { who: 'AGENT', do: 'Check any "closed" or "not ready" claim against the vendor hours and the packed stamp', within: 'on reply' },
      { who: 'OURS', do: 'Approve a switch to another courier if the slot is missed again', within: 'same day' },
    ],
    closesWhen: 'The courier scans the parcels as picked up',
    agentMay: ['Ask and remind in the group', 'Reject a claim the scans or the vendor stamp disprove', 'Move the pickup when the vendor is really closed'],
    personOnly: ['Switch courier', 'Cancel the booking'],
  },
  TRANSIT: {
    title: 'Parcel not moving',
    steps: [
      { who: 'AGENT', do: 'Ask the courier for the parcel’s real status, one message for all stuck parcels', within: 'at once' },
      { who: 'COURIER', do: 'Reply with the hub and a new date', within: '24 hours' },
      { who: 'OURS', do: 'Tell the customer the new date if it moved', within: 'same day' },
      { who: 'OURS', do: 'After 7 days with no scan, ask the courier to declare it lost and raise the claim', within: 'day 7' },
    ],
    closesWhen: 'A new scan shows the parcel moving, or the claim is raised',
    agentMay: ['Ask and remind in the group', 'Group many parcels with one cause into one incident'],
    personOnly: ['Declare lost and raise a claim', 'Refund the customer'],
  },
  DELIVERY: {
    title: 'Delivery failed',
    steps: [
      { who: 'AGENT', do: 'Send the customer the one-tap check: was anyone there, did anyone call?', within: 'at once' },
      { who: 'CUSTOMER', do: 'Answer, or fix the address or time', within: '24 hours' },
      { who: 'AGENT', do: 'Reject "customer not available" when the customer or the call log says nobody came', within: 'on reply' },
      { who: 'COURIER', do: 'Reattempt with the executive’s name and call log', within: '36 hours' },
      { who: 'OURS', do: 'Decide on return only after the second failed attempt', within: 'after attempt 2' },
    ],
    closesWhen: 'The delivered scan arrives, or a person approves the return',
    agentMay: ['Ask the customer and the courier', 'Reject an excuse the proof disproves'],
    personOnly: ['Approve the return to the seller', 'Cancel the order', 'Refund'],
  },
  RETURNS: {
    title: 'Return on its way back',
    steps: [
      { who: 'AGENT', do: 'Track the return and remind the courier when it stops moving', within: 'daily' },
      { who: 'VENDOR', do: 'Check the parcel when it arrives and mark it received', within: 'on arrival' },
      { who: 'OURS', do: 'Dispute the return charge if the return was the courier’s fault', within: '7 days' },
    ],
    closesWhen: 'The vendor marks the return received',
    agentMay: ['Remind the courier'],
    personOnly: ['Dispute the charge', 'Refund the customer'],
  },
  WEIGHT: {
    title: 'Weight charged higher than booked',
    steps: [
      { who: 'OURS', do: 'Attach the packing photo with the weight on the scale', within: '2 days' },
      { who: 'AGENT', do: 'Raise the dispute with the courier with the photo', within: 'on photo' },
      { who: 'COURIER', do: 'Accept or reject with its own photo', within: '7 days' },
    ],
    closesWhen: 'The charge is reversed, or a person accepts it',
    agentMay: ['Draft the dispute message'],
    personOnly: ['Accept the charge'],
  },
  MONEY: {
    title: 'Money owed or wrong',
    steps: [
      { who: 'AGENT', do: 'Match the payment or remittance order by order and list what is short', within: 'at once' },
      { who: 'OURS', do: 'Send the courier or the customer the list and the amount', within: 'same day' },
      { who: 'COURIER', do: 'Pay or explain each line', within: '7 days' },
    ],
    closesWhen: 'The money is seen in our account, or a person writes it off',
    agentMay: ['Match and list', 'Draft the claim (two people approve above Rs 5,000)'],
    personOnly: ['Write off', 'Refund', 'Cancel the order'],
  },
  BOOKING: {
    title: 'Booking or account problem',
    steps: [
      { who: 'AGENT', do: 'Ask the courier to make the change and confirm in the group', within: 'at once' },
      { who: 'COURIER', do: 'Confirm the change', within: '4 hours' },
    ],
    closesWhen: 'The courier confirms the booking is changed',
    agentMay: ['Ask and remind', 'Close the case when the courier confirms'],
    personOnly: ['Cancel the booking'],
  },
  OTHER: {
    title: 'Other problem',
    steps: [
      { who: 'OURS', do: 'Read the case and say who must act', within: '4 hours' },
      { who: 'AGENT', do: 'Ask and remind whoever is named', within: 'on the clock' },
    ],
    closesWhen: 'A person closes it with what fixed it',
    agentMay: ['Ask and remind'],
    personOnly: ['Anything that changes a booking or money'],
  },
};

const TYPE_BOOK: Record<string, Partial<Playbook>> = {
  FAKE_ATTEMPT: {
    title: 'Delivery marked failed, customer says nobody came',
    steps: [
      { who: 'AGENT', do: 'Ask the courier for the executive’s name, call log and a reattempt time', within: 'at once' },
      { who: 'AGENT', do: 'Check the delivery number’s call log for this parcel', within: 'on reply' },
      { who: 'COURIER', do: 'Reattempt the same or next day', within: '24 hours' },
      { who: 'OURS', do: 'Report the executive to the courier manager if it repeats', within: 'after the 2nd' },
    ],
  },
  LOST: { closesWhen: 'The courier pays the claim', personOnly: ['Raise the claim', 'Refund or reship to the customer'] },
  COURIER_HEALTH: {
    title: 'Courier worse than its own normal',
    steps: [
      { who: 'AGENT', do: 'Ask the courier what is wrong on their side', within: 'at once' },
      { who: 'OURS', do: 'Book new parcels with another courier while it lasts', within: 'same day' },
    ],
    closesWhen: 'Two checks in a row are back to its normal',
  },
};

export function playbookFor(type: string): Playbook {
  return { ...GROUP_BOOK[groupOf(type)], ...TYPE_BOOK[type] };
}
