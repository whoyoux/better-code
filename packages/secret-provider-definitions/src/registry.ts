import { makeSecretProviderDefinitionRegistry } from "@nowo-code-xd/secret-provider-core/shared/definition";
import * as OnePassword from "@nowo-code-xd/secret-provider-onepassword/shared/definition";

export const builtInSecretProviderDefinitions = makeSecretProviderDefinitionRegistry([
  OnePassword.definition,
]);
