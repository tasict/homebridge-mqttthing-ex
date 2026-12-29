// Subscribe/publish pipelines, ported from upstream libs/mqttlib.js.
//
// Pipeline order is compatibility-critical:
//   receive: debounce (outermost) -> apply decode -> codec decode -> jsonpath
//   publish: apply encode -> codec encode -> optimizedPublish
import { JSONPath } from 'jsonpath-plus';
import type { IClientPublishOptions } from 'mqtt';

import { getCodecFunction } from '../codec/loader.js';
import type { TopicSpec, ExtendedTopic } from '../config.js';
import { getApplyState, type MessageHandler, type MqttContext } from './context.js';
import { addHandler } from './dispatch.js';
import { COMMAND_EXPIRY_MS, mergeCommands, type Command } from './outbox.js';

/**
 * MQTT topic filter matching per spec, so wildcard subscriptions dispatch
 * (upstream issue #500: subscribing to `a/+/b` worked but incoming messages
 * were only matched by exact topic key and never delivered).
 */
export function topicFilterMatches(filter: string, topic: string): boolean {
  const f = filter.split('/');
  const t = topic.split('/');
  for (let i = 0; i < f.length; i++) {
    if (f[i] === '#') {
      return true;
    }
    if (i >= t.length) {
      return false;
    }
    if (f[i] === '+') {
      continue;
    }
    if (f[i] !== t[i]) {
      return false;
    }
  }
  return t.length === f.length;
}

/** Hand a message to the connection, which sends it or drops it if the broker stays away. */
export function rawSend(ctx: MqttContext, topic: string, messageString: string, command: Command): void {
  const { config, log } = ctx;
  ctx.outbox?.send({
    topic,
    message: messageString,
    options: (config.mqttPubOptions ?? {}) as IClientPublishOptions,
    issuedAt: command.issuedAt,
    onSend: () => {
      if (config.optimizePublishing && ctx.lastPubValues) {
        if (ctx.lastPubValues[topic] === messageString) {
          return false; // optimized - don't publish
        }
        ctx.lastPubValues[topic] = messageString;
      }
      if (config.logMqtt) {
        log('Publishing MQTT: ' + topic + ' = ' + messageString);
      }
      return true;
    },
    onDelivered: () => command.onDelivered?.(),
    onDrop: () => {
      log.warn('MQTT broker unavailable - dropped command [' + messageString + '] for topic [' + topic + ']');
      // it did not arrive, so optimizePublishing must let it through next time
      if (ctx.lastPubValues?.[topic] === messageString) {
        delete ctx.lastPubValues[topic];
      }
      command.onDropped?.();
    },
  });
}

/**
 * Final publishing step (upstream mqttlib.js:28-43): either the outbound
 * publish queue (when configured) or straight to the connection. The
 * optimizePublishing dedupe comes last, in rawSend(), where it is certain what
 * was sent before.
 */
export function optimizedPublish(
  topic: string,
  message: unknown,
  ctx: MqttContext,
  command: Command = { issuedAt: Date.now() },
): void {
  if (message === null || message === undefined) {
    // never publish literal 'null'/'undefined'; upstream crashed here when a
    // codec delivered null through output() (upstream issue #438)
    command.onDelivered?.();
    return;
  }
  const messageString = String(message);
  if (ctx.publishQueue) {
    ctx.publishQueue.enqueue(topic, messageString, command);
  } else {
    rawSend(ctx, topic, messageString, command);
  }
}

/** Subscribe a property handler to a topic (upstream mqttlib.js:221-327). */
export function subscribe(ctx: MqttContext, topicSpec: TopicSpec, property: string, handler: MessageHandler): void {
  const rawHandler = handler;
  const { mqttDispatch, log, mqttClient, codec, propDispatch, config } = ctx;
  if (!mqttClient) {
    log('ERROR: Call mqtt init() before subscribe()');
    return;
  }

  // debounce
  if (config.debounceRecvms) {
    const origHandler = handler;
    let debounceTimeout: NodeJS.Timeout | null = null;
    handler = (intopic, message) => {
      if (debounceTimeout) {
        clearTimeout(debounceTimeout);
      }
      debounceTimeout = setTimeout(() => {
        origHandler(intopic, message);
      }, config.debounceRecvms);
    };
  }

  let extendedTopic: ExtendedTopic | null = null;
  let topic: string;
  // send through any apply function
  if (typeof topicSpec !== 'string') {
    extendedTopic = topicSpec;
    topic = extendedTopic.topic;
    if (Object.prototype.hasOwnProperty.call(extendedTopic, 'apply')) {
      const previous = handler;
      const applyFn = Function('message', 'state', extendedTopic.apply as string);
      handler = (intopic, message) => {
        let decoded: unknown;
        try {
          decoded = applyFn(message, getApplyState(ctx, property));
          if (config.logMqtt) {
            log('apply() function decoded message to [' + decoded + ']');
          }
        } catch (ex) {
          log(
            'Decode function apply( message) { ' + extendedTopic!.apply + ' } failed for topic ' + topic +
              ' with message ' + message + ' - ' + ex,
          );
        }
        // null and undefined both suppress the message (upstream issue #458:
        // apply() returning null crashed instead of ignoring)
        if (decoded !== undefined && decoded !== null) {
          return previous(intopic, decoded);
        }
      };
    }
  } else {
    topic = topicSpec;
  }

  // send through codec's decode function
  const codecDecode = getCodecFunction(codec, property, 'decode');
  if (codecDecode) {
    const realHandler = handler;
    const output = (message: unknown) => {
      return realHandler(topic, message);
    };
    handler = (_intopic, message) => {
      const decoded = codecDecode(message, { topic, property, extendedTopic }, output);
      if (config.logMqtt) {
        log('codec decoded message to [' + decoded + ']');
      }
      if (decoded !== undefined && decoded !== null) {
        return output(decoded);
      }
    };
  }

  // register property dispatch (codec only)
  if (codec) {
    if (Object.prototype.hasOwnProperty.call(propDispatch, property)) {
      // new handler for existing property
      propDispatch[property].push(rawHandler);
    } else {
      // new property
      propDispatch[property] = [rawHandler];
      if (config.logMqtt) {
        log('Available codec notification property: ' + property);
      }
    }
  }

  // JSONPath
  const jsonpathIndex = topic?.indexOf('$') ?? -1;
  if (jsonpathIndex > 0) {
    const jsonpathQuery = topic.substring(jsonpathIndex);
    topic = topic.substring(0, jsonpathIndex);

    const lastHandler = handler;
    handler = (_intopic, message) => {
      const json = JSON.parse(String(message));
      const values = JSONPath({ path: jsonpathQuery, json }) as unknown[];
      const output = values.shift();
      if (config.logMqtt) {
        log(`jsonpath ${jsonpathQuery} decoded message to [${output}]`);
      }
      return lastHandler(topic, output);
    };
  }

  // register MQTT dispatch, subscribing the first time a topic is seen
  if (addHandler(mqttDispatch, topic, handler)) {
    mqttClient.subscribe(topic);
  }
}

/**
 * A codec may collect several commands for a topic and deliver one message for
 * all of them, as the JSON codec does. This takes those that are waiting for
 * such a message. The codec may also have decided against publishing anything,
 * so one that has waited for long is taken as done.
 */
function takeEncoded(ctx: MqttContext, topic: string): Command[] {
  const waiting = ctx.encoded?.[topic] ?? [];
  delete ctx.encoded?.[topic];
  return waiting.filter((command) => {
    const isRecent = Date.now() - command.issuedAt < COMMAND_EXPIRY_MS;
    if (!isRecent) {
      command.onDelivered?.();
    }
    return isRecent;
  });
}

/**
 * Publish a property value to a topic (upstream mqttlib.js:330-377).
 * The command says how long it may still wait for the broker, and is told
 * whether it was sent - see outbox.ts.
 */
export function publish(
  ctx: MqttContext,
  topicSpec: TopicSpec | undefined,
  property: string,
  message: unknown,
  command: Command = { issuedAt: Date.now() },
): void {
  const { log, mqttClient, codec } = ctx;
  if (!mqttClient) {
    log('ERROR: Call mqtt init() before publish()');
    return;
  }

  if (message === null || topicSpec === undefined) {
    command.onDelivered?.();
    return; // don't publish if message is null or topic is undefined
  }

  let extendedTopic: ExtendedTopic | null = null;
  let topic: string;
  // first of all, pass message through any user-supplied apply() function
  if (typeof topicSpec !== 'string') {
    // encode data with user-supplied apply() function
    extendedTopic = topicSpec;
    topic = extendedTopic.topic;
    if (Object.prototype.hasOwnProperty.call(extendedTopic, 'apply')) {
      try {
        // compiled inside the try: a syntax error must not escape, as publish()
        // also runs from timers, where nothing would catch it
        const applyFn = Function('message', 'state', extendedTopic.apply as string);
        message = applyFn(message, getApplyState(ctx, property));
      } catch (ex) {
        log(
          'Encode function apply( message ) { ' + extendedTopic.apply + ' } failed for topic ' + topic +
            ' with message ' + message + ' - ' + ex,
        );
        command.onDropped?.();
        return; // stop publish
      }
      if (message === null || message === undefined) {
        command.onDelivered?.();
        return;
      }
    }
  } else {
    topic = topicSpec;
  }

  const encoding = { command, published: false };
  const publishImpl = (finalMessage: unknown) => {
    encoding.published = true;
    const others = takeEncoded(ctx, topic).filter((earlier) => earlier !== command);
    optimizedPublish(topic, finalMessage, ctx, others.reduceRight((merged, earlier) => mergeCommands(earlier, merged), command));
  };

  // publish directly or through codec
  const codecEncode = getCodecFunction(codec, property, 'encode');
  if (codecEncode) {
    // send through codec's encode function
    let encoded: unknown;
    try {
      ctx.encoding = encoding; // for what the codec publishes itself
      encoded = codecEncode(message, { topic, property, extendedTopic }, publishImpl);
    } catch (ex) {
      log.error('Codec encode() failed for topic ' + topic + ' with message ' + message + ' - ' + ex);
      command.onDropped?.();
      return; // stop publish
    } finally {
      ctx.encoding = undefined;
    }
    if (encoded !== undefined) {
      publishImpl(encoded);
    } else if (!encoding.published) {
      ctx.encoded = { ...ctx.encoded, [topic]: [...takeEncoded(ctx, topic), command] };
    }
  } else {
    // publish as-is
    publishImpl(message);
  }
}
